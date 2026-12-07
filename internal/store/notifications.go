package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// Notification is something that concerns someone: kind "mention" (in a note), "member" (added to a vault; Detail is
// their role), "role" (their role in it changed; Detail is the new one) or "share" (a folder or note shared with them;
// Detail is the role).
type Notification struct {
	ID        string     `json:"id"`
	Kind      string     `json:"kind"`
	VaultID   *string    `json:"vaultId"`
	VaultName string     `json:"vaultName"`
	NoteID    *string    `json:"noteId"`
	Title     string     `json:"title"`
	Detail    string     `json:"detail"`
	Target    string     `json:"target"`
	Actor     *Person    `json:"actor"`
	CreatedAt time.Time  `json:"createdAt"`
	ReadAt    *time.Time `json:"readAt"`
}

type NewNotification struct {
	UserID  string
	Kind    string
	VaultID string
	NoteID  *string
	ActorID string
	Title   string
	Detail  string
	// Target is what opening it shows besides a note: "story:<board>:<story>"
	Target string
}

// keepNotifications is how many a person keeps: older ones go when new ones come.
const keepNotifications = 200

const notificationColumns = `n.id::text, n.kind, n.vault_id::text, COALESCE(v.name, ''), n.note_id::text, n.title, n.detail,
	a.id::text, a.username, a.display_name, n.created_at, n.read_at, n.target`

func scanNotification(row pgx.Row) (Notification, error) {
	var n Notification
	var actorID, username, displayName *string
	err := row.Scan(&n.ID, &n.Kind, &n.VaultID, &n.VaultName, &n.NoteID, &n.Title, &n.Detail, &actorID, &username, &displayName, &n.CreatedAt, &n.ReadAt, &n.Target)
	if actorID != nil {
		n.Actor = &Person{ID: *actorID, Username: *username, DisplayName: *displayName}
	}
	return n, err
}

const notificationFrom = `FROM notifications n LEFT JOIN vaults v ON v.id = n.vault_id LEFT JOIN users a ON a.id = n.actor_id`

// Notify stores a notification and returns it as its person sees it.
func (s *Store) Notify(ctx context.Context, in NewNotification) (Notification, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Notification{}, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	id := newID("")
	var actor *string
	if in.ActorID != "" {
		actor = &in.ActorID
	}
	if _, err := tx.Exec(ctx, `INSERT INTO notifications (id, user_id, kind, vault_id, note_id, actor_id, title, detail, target)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, id, in.UserID, in.Kind, in.VaultID, in.NoteID, actor, truncate(in.Title, 200), in.Detail, in.Target); err != nil {
		return Notification{}, mapErr(err, "", "")
	}
	if _, err := tx.Exec(ctx, `DELETE FROM notifications WHERE user_id = $1 AND id NOT IN
		(SELECT id FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2)`, in.UserID, keepNotifications); err != nil {
		return Notification{}, err
	}
	n, err := scanNotification(tx.QueryRow(ctx, `SELECT `+notificationColumns+` `+notificationFrom+` WHERE n.id = $1`, id))
	if err != nil {
		return Notification{}, err
	}
	return n, tx.Commit(ctx)
}

// Notifications lists a person's notifications, newest first, and how many are unread.
func (s *Store) Notifications(ctx context.Context, userID string, limit int) ([]Notification, int, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+notificationColumns+` `+notificationFrom+`
		WHERE n.user_id = $1 ORDER BY n.created_at DESC LIMIT $2`, userID, limit)
	if err != nil {
		return nil, 0, err
	}
	list, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (Notification, error) { return scanNotification(r) })
	if err != nil {
		return nil, 0, err
	}
	var unread int
	err = s.pool.QueryRow(ctx, `SELECT count(*) FROM notifications WHERE user_id = $1 AND read_at IS NULL`, userID).Scan(&unread)
	return list, unread, err
}

// ReadNotifications marks some of a person's notifications read, or all of them when ids is empty.
func (s *Store) ReadNotifications(ctx context.Context, userID string, ids []string) error {
	_, err := s.pool.Exec(ctx, `UPDATE notifications SET read_at = now()
		WHERE user_id = $1 AND read_at IS NULL AND (cardinality($2::uuid[]) = 0 OR id = ANY($2::uuid[]))`, userID, ids)
	return err
}
