// ink: notes, folders and links between them, served as a web app backed by Postgres.
//
//	ink serve         start the web app and its API
//	ink healthcheck   ask a running server whether it and its database answer (the Docker image uses it)
//	ink user …        manage accounts from the server
//	ink auth …        see or change how people sign in
//	ink vault …       list the vaults, or give one an owner again
//	ink version
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/Thrashy190/ink/internal/config"
	"github.com/Thrashy190/ink/internal/files"
	"github.com/Thrashy190/ink/internal/live"
	"github.com/Thrashy190/ink/internal/server"
	"github.com/Thrashy190/ink/internal/store"
	"github.com/Thrashy190/ink/web"
)

// version is set at build time: go build -ldflags "-X main.version=1.2.3".
var version = "dev"

const usage = `ink — connected notes in Markdown

Usage:
  ink serve                      start the web app and its API (INK_ADDR, default 127.0.0.1:8080)
  ink healthcheck                check that a running server and its database answer
  ink version

  ink user list                  list the accounts
  ink user add NAME [--admin]    create an account; asks for its password
  ink user password NAME         set an account's password and sign it out everywhere
  ink user admin NAME on|off     give or take admin rights
  ink user enable|disable NAME   let an account sign in, or stop it

  ink auth show                  how people sign in, and where that is set
  ink auth local                 switch from SSO to passwords, when the provider is down (setup screen only)
  ink auth reset                 forget what the setup screen chose: it opens again

  ink vault list                 every vault, its owners and how many members it has
  ink vault owner VAULT NAME     make an account an owner of a vault (VAULT: its id in ink vault list)

In Docker: docker compose exec ink /ink user list
Settings come from the environment: see docs/configuration.md. Signing in: docs/authentication.md.
`

func main() {
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stdout, nil)))
	if len(os.Args) < 2 {
		fmt.Fprint(os.Stderr, usage)
		os.Exit(2)
	}
	cmd, args := os.Args[1], os.Args[2:]
	switch cmd {
	case "version", "--version", "-v":
		fmt.Println("ink", version)
		return
	case "help", "--help", "-h":
		fmt.Print(usage)
		return
	}

	cfg, err := config.Load()
	if err != nil {
		fmt.Fprintln(os.Stderr, "ink: settings:", err)
		os.Exit(1)
	}
	switch cmd {
	case "serve":
		err = serve(cfg)
	case "healthcheck":
		err = healthcheck(cfg)
	case "user":
		err = userCommand(cfg, args)
	case "auth":
		err = authCommand(cfg, args)
	case "vault":
		err = vaultCommand(cfg, args)
	default:
		fmt.Fprintf(os.Stderr, "ink: unknown command %q\n\n%s", cmd, usage)
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "ink:", err)
		os.Exit(1)
	}
}

func serve(cfg config.Config) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	st, err := store.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer st.Close()

	if err := st.Migrate(ctx); err != nil {
		return fmt.Errorf("migrate: %w", err)
	}
	st.SeedNewAccounts(cfg.Seed)
	auth, err := server.NewAuth(ctx, st, cfg)
	if err != nil {
		return err
	}
	go auth.Run(ctx)

	attachments, err := files.Open(cfg.DataDir)
	if err != nil {
		return err
	}
	hub := live.NewHub(st)
	go hub.Run(ctx)
	go forgetOldHistory(ctx, st, cfg.HistoryDays)
	go sweepFiles(ctx, st, attachments)
	// Text typed in the last moments before a stop is saved once the server stops taking requests
	defer hub.Stop()

	srv := &http.Server{
		Addr:              cfg.Addr,
		Handler:           server.NewRouter(st, auth, hub, attachments, web.Static()),
		ReadHeaderTimeout: 10 * time.Second,
	}
	errs := make(chan error, 1)
	go func() {
		slog.Info("listening", "addr", "http://"+localAddr(cfg.Addr), "version", version, "auth", auth.Settings().Mode)
		if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
			errs <- err
		}
		close(errs)
	}()

	select {
	case err := <-errs:
		return err
	case <-ctx.Done():
	}
	slog.Info("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return srv.Shutdown(shutdownCtx)
}

func healthcheck(cfg config.Config) error {
	client := http.Client{Timeout: 3 * time.Second}
	res, err := client.Get("http://" + localAddr(cfg.Addr) + "/api/health")
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("health check answered %s", res.Status)
	}
	return nil
}

// localAddr turns a listen address into one this machine can connect to: ":8080" and "0.0.0.0:8080" become
// "127.0.0.1:8080".
func localAddr(addr string) string {
	if strings.HasPrefix(addr, ":") {
		return "127.0.0.1" + addr
	}
	if rest, ok := strings.CutPrefix(addr, "0.0.0.0:"); ok {
		return "127.0.0.1:" + rest
	}
	return addr
}

// forgetOldHistory deletes activity and versions older than INK_HISTORY_DAYS, at start and once a day.
func forgetOldHistory(ctx context.Context, st *store.Store, days int) {
	tick := time.NewTicker(24 * time.Hour)
	defer tick.Stop()
	for {
		if err := st.ForgetHistory(ctx, days); err != nil && ctx.Err() == nil {
			slog.Error("forgetting old history", "err", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// sweepFiles deletes, once an hour, the files of attachments and diagrams' icons deleted with their folder or vault.
func sweepFiles(ctx context.Context, st *store.Store, fs *files.Store) {
	tick := time.NewTicker(time.Hour)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			fs.Sweep(ctx, func(vault, id string) (bool, error) { return st.FileExists(ctx, vault, id) })
		}
	}
}
