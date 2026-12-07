package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"
	"text/tabwriter"
	"time"

	"github.com/google/uuid"
	"golang.org/x/term"

	"github.com/Thrashy190/ink/internal/auth"
	"github.com/Thrashy190/ink/internal/config"
	"github.com/Thrashy190/ink/internal/server"
	"github.com/Thrashy190/ink/internal/store"
)

// openStore connects for a command, without waiting long: the database should already be up.
func openStore(cfg config.Config) (*store.Store, context.Context, func(), error) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	st, err := store.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		cancel()
		return nil, nil, nil, err
	}
	if err := st.Migrate(ctx); err != nil {
		st.Close()
		cancel()
		return nil, nil, nil, fmt.Errorf("migrate: %w", err)
	}
	st.SeedNewAccounts(cfg.Seed)
	return st, ctx, func() { st.Close(); cancel() }, nil
}

func userCommand(cfg config.Config, args []string) error {
	if len(args) == 0 {
		return errors.New("which one? ink user list|add|password|admin|enable|disable (ink help)")
	}
	st, ctx, done, err := openStore(cfg)
	if err != nil {
		return err
	}
	defer done()

	find := func() (store.User, error) {
		if len(args) < 2 {
			return store.User{}, fmt.Errorf("ink user %s needs a username", args[0])
		}
		u, _, err := st.UserCredentials(ctx, strings.ToLower(args[1]))
		if errors.Is(err, store.ErrNotFound) {
			return u, fmt.Errorf("no account is called %q (ink user list)", args[1])
		}
		return u, err
	}

	switch args[0] {
	case "list":
		users, err := st.Users(ctx)
		if err != nil {
			return err
		}
		w := tabwriter.NewWriter(os.Stdout, 0, 4, 2, ' ', 0)
		fmt.Fprintln(w, "USERNAME\tNAME\tSIGNS IN WITH\tADMIN\tDISABLED\tLAST SIGN-IN")
		for _, u := range users {
			with := "password"
			if u.SSO {
				with = "SSO"
				if u.HasPassword {
					with = "SSO, password"
				}
			} else if !u.HasPassword {
				with = "(no password yet)"
			}
			last := "never"
			if u.LastLoginAt != nil {
				last = u.LastLoginAt.Local().Format("2006-01-02 15:04")
			}
			fmt.Fprintf(w, "%s\t%s\t%s\t%s\t%s\t%s\n", u.Username, u.DisplayName, with, yesNo(u.IsAdmin), yesNo(u.Disabled), last)
		}
		return w.Flush()

	case "add":
		if len(args) < 2 {
			return errors.New("ink user add needs a username")
		}
		name := strings.ToLower(args[1])
		admin := slices.Contains(args[2:], "--admin")
		password, err := askPassword(name)
		if err != nil {
			return err
		}
		hash, err := auth.HashPassword(password)
		if err != nil {
			return err
		}
		u, err := st.CreateUser(ctx, store.NewUser{ID: uuid.NewString(), Username: name, DisplayName: name, PasswordHash: &hash, IsAdmin: admin})
		if err != nil {
			return err
		}
		fmt.Printf("Created %s%s.\n", u.Username, map[bool]string{true: ", an admin", false: ""}[u.IsAdmin])
		return nil

	case "password":
		u, err := find()
		if err != nil {
			return err
		}
		password, err := askPassword(u.Username)
		if err != nil {
			return err
		}
		hash, err := auth.HashPassword(password)
		if err != nil {
			return err
		}
		if err := st.SetPassword(ctx, u.ID, hash, nil); err != nil {
			return err
		}
		fmt.Printf("Set the password of %s and signed it out everywhere.\n", u.Username)
		if u.SSO {
			fmt.Println("It signs in with SSO; the password works when Ink uses passwords (ink auth local).")
		}
		return nil

	case "admin":
		u, err := find()
		if err != nil {
			return err
		}
		if len(args) < 3 || (args[2] != "on" && args[2] != "off") {
			return errors.New("ink user admin NAME on|off")
		}
		on := args[2] == "on"
		if _, err := st.UpdateUser(ctx, u.ID, store.UserPatch{IsAdmin: &on}); err != nil {
			return err
		}
		fmt.Printf("%s is %san admin.\n", u.Username, map[bool]string{true: "", false: "no longer "}[on])
		if u.SSO {
			fmt.Println("With an admin group set, the next SSO sign-in sets this from the group again.")
		}
		return nil

	case "enable", "disable":
		u, err := find()
		if err != nil {
			return err
		}
		disabled := args[0] == "disable"
		if _, err := st.UpdateUser(ctx, u.ID, store.UserPatch{Disabled: &disabled}); err != nil {
			return err
		}
		fmt.Printf("%s is %sd.\n", u.Username, args[0])
		return nil
	}
	return fmt.Errorf("unknown command: ink user %s (ink help)", args[0])
}

func authCommand(cfg config.Config, args []string) error {
	if len(args) == 0 {
		return errors.New("which one? ink auth show|local|reset (ink help)")
	}
	st, ctx, done, err := openStore(cfg)
	if err != nil {
		return err
	}
	defer done()

	saved, _, err := st.Setting(ctx, server.SettingMode)
	if err != nil {
		return err
	}
	switch args[0] {
	case "show":
		mode, source := cfg.Auth.Mode, "the environment (INK_AUTH)"
		if mode == "" {
			mode, source = saved, "the setup screen"
		}
		if mode == "" {
			fmt.Println("Not set up yet: open Ink in a browser and enter the setup code from its log.")
			return nil
		}
		fmt.Printf("People sign in with %s, set by %s.\n", map[string]string{"local": "passwords kept by Ink", "oidc": "SSO (OpenID Connect)"}[mode], source)
		if mode == "oidc" && cfg.Auth.Mode == "" {
			raw, _, _ := st.Setting(ctx, server.SettingOIDC)
			public, _, _ := st.Setting(ctx, server.SettingPublicURL)
			fmt.Printf("Ink's address: %s\nProvider: %s\n", public, hideSecret(raw))
		}
		if mode == "oidc" && cfg.Auth.Mode != "" {
			o := cfg.Auth.OIDC
			fmt.Printf("Issuer: %s\nClient ID: %s\nAccess group: %s\nAdmin group: %s\n", o.Issuer, o.ClientID, orNone(o.AccessGroup), orNone(o.AdminGroup))
		}
		return nil

	case "local":
		if cfg.Auth.Mode != "" {
			return fmt.Errorf("INK_AUTH=%s is set in the environment: change it there (INK_AUTH=local) and restart Ink", cfg.Auth.Mode)
		}
		if err := st.SetSettings(ctx, map[string]string{server.SettingMode: "local"}); err != nil {
			return err
		}
		fmt.Println("Ink now signs people in with passwords. Restart it (docker compose restart ink), then give")
		fmt.Println("yourself a password: ink user password NAME. ink auth reset brings the setup screen back to set SSO up again.")
		return nil

	case "reset":
		if cfg.Auth.Mode != "" {
			return fmt.Errorf("INK_AUTH=%s is set in the environment, which the setup screen can't override: change it there", cfg.Auth.Mode)
		}
		if err := st.SetSettings(ctx, map[string]string{server.SettingMode: "", server.SettingOIDC: "", server.SettingPublicURL: ""}); err != nil {
			return err
		}
		fmt.Println("Forgot how people sign in; accounts stay. Restart Ink (docker compose restart ink) and open it:")
		fmt.Println("the setup screen asks for the new setup code from its log.")
		return nil
	}
	return fmt.Errorf("unknown command: ink auth %s (ink help)", args[0])
}

// askPassword reads a new password twice from the terminal, without showing it, or once from standard input when
// that is not a terminal (to script it).
func askPassword(username string) (string, error) {
	var password string
	fd := int(os.Stdin.Fd())
	if term.IsTerminal(fd) {
		fmt.Fprintf(os.Stderr, "New password for %s: ", username)
		first, err := term.ReadPassword(fd)
		fmt.Fprintln(os.Stderr)
		if err != nil {
			return "", err
		}
		fmt.Fprint(os.Stderr, "Again: ")
		second, err := term.ReadPassword(fd)
		fmt.Fprintln(os.Stderr)
		if err != nil {
			return "", err
		}
		if string(first) != string(second) {
			return "", errors.New("the two passwords differ")
		}
		password = string(first)
	} else {
		line, err := bufio.NewReader(os.Stdin).ReadString('\n')
		if err != nil && line == "" {
			return "", errors.New("no password on standard input")
		}
		password = strings.TrimRight(line, "\r\n")
	}
	if err := auth.CheckPasswordRules(password, username); err != nil {
		return "", fmt.Errorf("password: %w", err)
	}
	return password, nil
}

func yesNo(b bool) string {
	if b {
		return "yes"
	}
	return ""
}

func orNone(s string) string {
	if s == "" {
		return "(none)"
	}
	return s
}

// hideSecret drops the client secret from the saved SSO settings before printing them.
func hideSecret(raw string) string {
	var o config.OIDC
	if err := json.Unmarshal([]byte(raw), &o); err != nil {
		return "(unreadable: ink auth reset starts over)"
	}
	return fmt.Sprintf("issuer %s, client ID %s, access group %s, admin group %s", o.Issuer, o.ClientID, orNone(o.AccessGroup), orNone(o.AdminGroup))
}

// vaultCommand lets an admin on the server give a vault an owner again, when its only owner can no longer sign in.
func vaultCommand(cfg config.Config, args []string) error {
	if len(args) == 0 {
		return errors.New("which one? ink vault list|owner (ink help)")
	}
	st, ctx, done, err := openStore(cfg)
	if err != nil {
		return err
	}
	defer done()

	switch args[0] {
	case "list":
		vaults, err := st.AllVaults(ctx)
		if err != nil {
			return err
		}
		w := tabwriter.NewWriter(os.Stdout, 0, 4, 2, ' ', 0)
		fmt.Fprintln(w, "ID\tNAME\tOWNERS\tMEMBERS")
		for _, v := range vaults {
			owners := strings.Join(v.Owners, ", ")
			if owners == "" {
				owners = "(none)"
			}
			fmt.Fprintf(w, "%s\t%s\t%s\t%d\n", v.ID, v.Name, owners, v.Members)
		}
		return w.Flush()

	case "owner":
		if len(args) < 3 || uuid.Validate(args[1]) != nil {
			return errors.New("ink vault owner VAULT NAME: VAULT is the id ink vault list shows")
		}
		u, err := st.UserByUsername(ctx, strings.ToLower(args[2]))
		if errors.Is(err, store.ErrNotFound) {
			return fmt.Errorf("no account is called %q (ink user list)", args[2])
		}
		if err != nil {
			return err
		}
		if _, _, err := st.SetMember(ctx, args[1], u.ID, store.RoleOwner); err != nil {
			if errors.Is(err, store.ErrInvalid) {
				return fmt.Errorf("no vault has the id %s (ink vault list)", args[1])
			}
			return err
		}
		fmt.Printf("%s is now an owner of the vault.\n", u.Username)
		return nil
	}
	return fmt.Errorf("unknown command ink vault %s (ink help)", args[0])
}
