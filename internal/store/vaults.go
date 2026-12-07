package store

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
)

// Scope is who is asking, and in which vault. Notes and folders belong to the vault; areas, tasks, events and boards
// belong to one member in it. The server makes a Scope only after checking that the user is a member of the vault,
// and every query that takes one stays inside it.
type Scope struct {
	VaultID string
	UserID  string
}

// Role is what a member may do in a vault.
type Role string

const (
	// RoleOwner does everything, including choosing the members and deleting the vault.
	RoleOwner Role = "owner"
	// RoleEditor writes notes and folders.
	RoleEditor Role = "editor"
	// RoleReader reads notes and folders.
	RoleReader Role = "reader"
	// RoleGuest is someone who is not a member but has part of the vault shared with them: what they may do depends on
	// each folder or note (Access).
	RoleGuest Role = "guest"
)

// Valid says whether r is a role a member can have.
func (r Role) Valid() bool { return r == RoleOwner || r == RoleEditor || r == RoleReader }

// CanWrite says whether the role may change the vault's notes and folders.
func (r Role) CanWrite() bool { return r == RoleOwner || r == RoleEditor }

// Vault is a vault as one of its members sees it.
type Vault struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Icon and Color tell it apart at a glance: one of VaultIcons, and a colour; none, Ink's mark
	Icon  string  `json:"icon"`
	Color *string `json:"color"`
	// Role is the member's own.
	Role    Role `json:"role"`
	Members int  `json:"members"`
	// Owner is the name of its first owner, to tell vaults with the same name apart
	Owner   string    `json:"owner"`
	Created time.Time `json:"createdAt"`
}

// Member is someone in a vault.
type Member struct {
	UserID      string    `json:"userId"`
	Username    string    `json:"username"`
	DisplayName string    `json:"displayName"`
	Disabled    bool      `json:"disabled"`
	Role        Role      `json:"role"`
	Since       time.Time `json:"since"`
}

// Person is an account as everyone signed in may see it: to choose members, and later to @mention.
type Person struct {
	ID          string `json:"id"`
	Username    string `json:"username"`
	DisplayName string `json:"displayName"`
}

// PersonalVault is the name of the vault each account starts with.
const PersonalVault = "Personal"

const vaultColumns = `v.id::text, v.name, v.icon, v.color, COALESCE(m.role, 'guest'), (SELECT count(*) FROM vault_members c WHERE c.vault_id = v.id),
	COALESCE((SELECT COALESCE(NULLIF(u.display_name, ''), u.username) FROM vault_members o JOIN users u ON u.id = o.user_id
		WHERE o.vault_id = v.id AND o.role = 'owner' ORDER BY o.created_at LIMIT 1), ''), v.created_at`

// inVaultOf joins a vault with the user's membership ($1 is the user), keeping the vaults they are a member of and
// those where something is shared with them.
const inVaultOf = `FROM vaults v LEFT JOIN vault_members m ON m.vault_id = v.id AND m.user_id = $1
	WHERE (m.user_id IS NOT NULL OR EXISTS (SELECT 1 FROM shares s WHERE s.vault_id = v.id AND s.user_id = $1))`

func scanVault(row pgx.Row) (Vault, error) {
	var v Vault
	err := row.Scan(&v.ID, &v.Name, &v.Icon, &v.Color, &v.Role, &v.Members, &v.Owner, &v.Created)
	return v, err
}

// Vaults lists the vaults the user is a member of, in the order they joined them (their own first), then those
// where something is shared with them.
func (s *Store) Vaults(ctx context.Context, userID string) ([]Vault, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+vaultColumns+` `+inVaultOf+`
		ORDER BY m.created_at NULLS LAST, lower(v.name)`, userID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Vault, error) { return scanVault(r) })
}

// VaultOf is one vault as the user sees it. A vault where they are neither a member nor a guest is not found, as if
// it did not exist.
func (s *Store) VaultOf(ctx context.Context, sc Scope) (Vault, error) {
	v, err := scanVault(s.pool.QueryRow(ctx, `SELECT `+vaultColumns+` `+inVaultOf+` AND v.id = $2`, sc.UserID, sc.VaultID))
	return v, orNotFound(err, "vault")
}

func vaultName(name string) (string, error) { return requireText(name, 80, "the vault's name") }

// CreateVault makes a vault with the user as its owner.
func (s *Store) CreateVault(ctx context.Context, userID, id, name string) (Vault, error) {
	name, err := vaultName(name)
	if err != nil {
		return Vault{}, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Vault{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	id = newID(id)
	if err := insertVault(ctx, tx, id, name, userID); err != nil {
		return Vault{}, mapErr(err, "", "the account doesn't exist")
	}
	if err := tx.Commit(ctx); err != nil {
		return Vault{}, err
	}
	return s.VaultOf(ctx, Scope{VaultID: id, UserID: userID})
}

func insertVault(ctx context.Context, tx pgx.Tx, id, name, owner string) error {
	if _, err := tx.Exec(ctx, `INSERT INTO vaults (id, name) VALUES ($1, $2)`, id, name); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `INSERT INTO vault_members (vault_id, user_id, role) VALUES ($1, $2, 'owner')`, id, owner)
	return err
}

func (s *Store) RenameVault(ctx context.Context, sc Scope, name string) (Vault, error) {
	name, err := vaultName(name)
	if err != nil {
		return Vault{}, err
	}
	tag, err := s.pool.Exec(ctx, `UPDATE vaults SET name = $2, updated_at = now() WHERE id = $1`, sc.VaultID, name)
	if err != nil {
		return Vault{}, mapErr(err, "", "")
	}
	if tag.RowsAffected() == 0 {
		return Vault{}, notFound("vault not found")
	}
	return s.VaultOf(ctx, sc)
}

// VaultIcons are the icons a vault may have, as the web app names them.
var VaultIcons = []string{"briefcase", "house", "student", "heart", "book", "code", "flask", "palette", "music", "camera", "airplane",
	"leaf", "barbell", "coins", "users", "star", "rocket", "globe", "cloud", "lightbulb"}

// SetVaultLook gives the vault an icon ("" for none) and a colour (nil for none).
func (s *Store) SetVaultLook(ctx context.Context, sc Scope, icon string, color *string) (Vault, error) {
	if icon != "" && !slices.Contains(VaultIcons, icon) {
		return Vault{}, invalid("that is not one of the icons a vault can have")
	}
	color, err := optionalColor(color)
	if err != nil {
		return Vault{}, err
	}
	tag, err := s.pool.Exec(ctx, `UPDATE vaults SET icon = $2, color = $3, updated_at = now() WHERE id = $1`, sc.VaultID, icon, color)
	if err != nil {
		return Vault{}, err
	}
	if tag.RowsAffected() == 0 {
		return Vault{}, notFound("vault not found")
	}
	return s.VaultOf(ctx, sc)
}

// DeleteVault removes a vault with everything in it, everyone's. Nobody is left without a vault: the user's last one
// stays.
func (s *Store) DeleteVault(ctx context.Context, sc Scope) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var others int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM vault_members WHERE user_id = $1 AND vault_id <> $2`, sc.UserID, sc.VaultID).Scan(&others); err != nil {
		return err
	}
	if others == 0 {
		return conflict("this is your only vault: make another one before deleting it")
	}
	tag, err := tx.Exec(ctx, `DELETE FROM vaults WHERE id = $1`, sc.VaultID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound("vault not found")
	}
	return tx.Commit(ctx)
}

// Members lists who is in a vault: owners first, then by name.
func (s *Store) Members(ctx context.Context, vaultID string) ([]Member, error) {
	rows, err := s.pool.Query(ctx, `SELECT u.id::text, u.username, u.display_name, u.disabled, m.role, m.created_at
		FROM vault_members m JOIN users u ON u.id = m.user_id
		WHERE m.vault_id = $1
		ORDER BY m.role = 'owner' DESC, m.role = 'editor' DESC, lower(COALESCE(NULLIF(u.display_name, ''), u.username))`, vaultID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Member, error) {
		var m Member
		err := r.Scan(&m.UserID, &m.Username, &m.DisplayName, &m.Disabled, &m.Role, &m.Since)
		return m, err
	})
}

// errNoOwner keeps every vault with someone who can choose its members.
var errNoOwner = conflict("a vault needs an owner: make someone else its owner first, or delete the vault")

func checkOwners(ctx context.Context, tx pgx.Tx, vaultID string) error {
	var n int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM vault_members WHERE vault_id = $1 AND role = 'owner'`, vaultID).Scan(&n); err != nil {
		return err
	}
	if n == 0 {
		return errNoOwner
	}
	return nil
}

// SetMember adds someone to a vault with a role, or changes their role, and returns the role they had before ("" when
// they were not a member). A vault always keeps an owner.
func (s *Store) SetMember(ctx context.Context, vaultID, userID string, role Role) (Member, Role, error) {
	if !role.Valid() {
		return Member{}, "", invalid("a role is owner, editor or reader")
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Member{}, "", err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var before Role
	if err := tx.QueryRow(ctx, `SELECT role FROM vault_members WHERE vault_id = $1 AND user_id = $2 FOR UPDATE`, vaultID, userID).Scan(&before); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return Member{}, "", err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO vault_members (vault_id, user_id, role) VALUES ($1, $2, $3)
		ON CONFLICT (vault_id, user_id) DO UPDATE SET role = EXCLUDED.role`, vaultID, userID, role); err != nil {
		return Member{}, "", mapErr(err, "", "that account doesn't exist")
	}
	if err := checkOwners(ctx, tx, vaultID); err != nil {
		return Member{}, "", err
	}
	var m Member
	if err := tx.QueryRow(ctx, `SELECT u.id::text, u.username, u.display_name, u.disabled, m.role, m.created_at
		FROM vault_members m JOIN users u ON u.id = m.user_id WHERE m.vault_id = $1 AND m.user_id = $2`, vaultID, userID).
		Scan(&m.UserID, &m.Username, &m.DisplayName, &m.Disabled, &m.Role, &m.Since); err != nil {
		return Member{}, "", err
	}
	return m, before, tx.Commit(ctx)
}

// RemoveMember takes someone out of a vault, with everything shared with them in it: an owner removing them, or they
// leaving. Their areas, tasks, events and boards in it stay, unseen, and are there again if they come back. A vault
// always keeps an owner.
func (s *Store) RemoveMember(ctx context.Context, vaultID, userID string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	members, err := tx.Exec(ctx, `DELETE FROM vault_members WHERE vault_id = $1 AND user_id = $2`, vaultID, userID)
	if err != nil {
		return err
	}
	shares, err := tx.Exec(ctx, `DELETE FROM shares WHERE vault_id = $1 AND user_id = $2`, vaultID, userID)
	if err != nil {
		return err
	}
	if members.RowsAffected()+shares.RowsAffected() == 0 {
		return notFound("they are not in this vault")
	}
	if err := checkOwners(ctx, tx, vaultID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// People lists the accounts that can sign in, for choosing members.
func (s *Store) People(ctx context.Context) ([]Person, error) {
	rows, err := s.pool.Query(ctx, `SELECT id::text, username, display_name FROM users WHERE NOT disabled
		ORDER BY lower(COALESCE(NULLIF(display_name, ''), username))`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Person, error) {
		var p Person
		err := r.Scan(&p.ID, &p.Username, &p.DisplayName)
		return p, err
	})
}

// UserByUsername finds an account by its username.
func (s *Store) UserByUsername(ctx context.Context, username string) (User, error) {
	u, err := scanUser(s.pool.QueryRow(ctx, `SELECT `+userColumns+` FROM users WHERE username = $1`, username))
	return u, orNotFound(err, "user")
}

// firstAccountLock keeps two accounts created at once from both taking what Ink held before it had accounts.
const firstAccountLock = 0x1a2b_0002

// startVaults gives a new account its vaults, inside the transaction that creates it. The first account ever takes
// what Ink held before it had accounts, if anything; every other account gets a vault of its own, with the welcome
// notes when seed is on.
func startVaults(ctx context.Context, tx pgx.Tx, userID string, seed bool) error {
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1)`, firstAccountLock); err != nil {
		return err
	}
	var adopted int64
	var first bool
	if err := tx.QueryRow(ctx, `SELECT NOT EXISTS (SELECT 1 FROM users WHERE id <> $1)`, userID).Scan(&first); err != nil {
		return err
	}
	if first {
		tag, err := tx.Exec(ctx, `INSERT INTO vault_members (vault_id, user_id, role)
			SELECT v.id, $1, 'owner' FROM vaults v WHERE NOT EXISTS (SELECT 1 FROM vault_members m WHERE m.vault_id = v.id)`, userID)
		if err != nil {
			return err
		}
		adopted = tag.RowsAffected()
		for _, table := range []string{"areas", "tasks", "events", "boards"} {
			if _, err := tx.Exec(ctx, `UPDATE `+table+` SET owner_id = $1 WHERE owner_id IS NULL`, userID); err != nil {
				return err
			}
		}
	}
	if adopted > 0 {
		return nil
	}
	id := newID("")
	if err := insertVault(ctx, tx, id, PersonalVault, userID); err != nil {
		return err
	}
	if seed {
		return seedVault(ctx, tx, id)
	}
	return nil
}

// leaveVaults runs before an account is deleted, in the same transaction: in each shared vault where it is the only
// owner, the member there longest with the highest role becomes the owner; vaults it alone was in are deleted.
func leaveVaults(ctx context.Context, tx pgx.Tx, userID string) error {
	if _, err := tx.Exec(ctx, `
		UPDATE vault_members m SET role = 'owner'
		FROM (
			SELECT DISTINCT ON (o.vault_id) o.vault_id, o.user_id
			FROM vault_members o
			WHERE o.user_id <> $1
			  AND o.vault_id IN (SELECT vault_id FROM vault_members WHERE user_id = $1 AND role = 'owner')
			  AND NOT EXISTS (SELECT 1 FROM vault_members x WHERE x.vault_id = o.vault_id AND x.role = 'owner' AND x.user_id <> $1)
			ORDER BY o.vault_id, o.role = 'editor' DESC, o.created_at
		) heir
		WHERE m.vault_id = heir.vault_id AND m.user_id = heir.user_id`, userID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM vaults v WHERE EXISTS (SELECT 1 FROM vault_members WHERE vault_id = v.id AND user_id = $1)
		AND NOT EXISTS (SELECT 1 FROM vault_members WHERE vault_id = v.id AND user_id <> $1)`, userID); err != nil {
		return err
	}
	// The pages they made in the tree, and their events on calendar pages, are the vault's: they go to one of its
	// owners, without the areas, which were the person's own
	heir := `(SELECT m.user_id FROM vault_members m WHERE m.vault_id = %s.vault_id AND m.user_id <> $1 ORDER BY m.role = 'owner' DESC, m.created_at LIMIT 1)`
	if _, err := tx.Exec(ctx, fmt.Sprintf(`UPDATE boards SET owner_id = %s, area_id = NULL WHERE owner_id = $1 AND place = 'tree'`, fmt.Sprintf(heir, "boards")), userID); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, fmt.Sprintf(`UPDATE events SET owner_id = %s, area_id = NULL WHERE owner_id = $1 AND calendar_id IS NOT NULL`, fmt.Sprintf(heir, "events")), userID)
	return err
}

// VaultSummary is a vault as the server's command line lists it, for an admin who has to fix who owns it.
type VaultSummary struct {
	ID      string
	Name    string
	Owners  []string
	Members int
}

// AllVaults lists every vault with its owners' usernames, for `ink vault list`. The web app never shows this: an
// admin manages accounts, not other people's vaults.
func (s *Store) AllVaults(ctx context.Context) ([]VaultSummary, error) {
	rows, err := s.pool.Query(ctx, `SELECT v.id::text, v.name,
			COALESCE(array_agg(u.username ORDER BY u.username) FILTER (WHERE m.role = 'owner'), '{}'),
			count(m.user_id)
		FROM vaults v
		LEFT JOIN vault_members m ON m.vault_id = v.id
		LEFT JOIN users u ON u.id = m.user_id
		GROUP BY v.id ORDER BY lower(v.name), v.created_at`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (VaultSummary, error) {
		var v VaultSummary
		err := r.Scan(&v.ID, &v.Name, &v.Owners, &v.Members)
		return v, err
	})
}
