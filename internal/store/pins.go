package store

import (
	"context"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Pin is something a person pinned to the top of the sidebar in a vault: a note, board, calendar or diagram.
type Pin struct {
	Kind string `json:"kind"`
	ID   string `json:"id"`
}

// MaxPins is how many things one person may pin in a vault.
const MaxPins = 50

// Pins lists what the person pinned in the vault, in their order.
func (s *Store) Pins(ctx context.Context, sc Scope) ([]Pin, error) {
	rows, err := s.pool.Query(ctx, `SELECT kind, item_id::text FROM pins WHERE user_id = $1 AND vault_id = $2 ORDER BY position`, sc.UserID, sc.VaultID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Pin])
}

// SetPins replaces what the person pinned in the vault with pins, in that order.
func (s *Store) SetPins(ctx context.Context, sc Scope, pins []Pin) ([]Pin, error) {
	if len(pins) > MaxPins {
		return nil, invalid("pin up to 50 things")
	}
	seen := map[Pin]bool{}
	for _, p := range pins {
		switch p.Kind {
		case "note", "board", "calendar", "diagram":
		default:
			return nil, invalid(`a pin is a "note", "board", "calendar" or "diagram"`)
		}
		if uuid.Validate(p.ID) != nil {
			return nil, invalid("invalid id")
		}
		if seen[p] {
			return nil, invalid("something is pinned twice")
		}
		seen[p] = true
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck // a no-op after Commit
	if _, err := tx.Exec(ctx, `DELETE FROM pins WHERE user_id = $1 AND vault_id = $2`, sc.UserID, sc.VaultID); err != nil {
		return nil, err
	}
	for i, p := range pins {
		if _, err := tx.Exec(ctx, `INSERT INTO pins (user_id, vault_id, kind, item_id, position) VALUES ($1, $2, $3, $4, $5)`,
			sc.UserID, sc.VaultID, p.Kind, p.ID, i); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return pins, nil
}
