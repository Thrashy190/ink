package store

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
)

// Area is a responsibility tasks and boards are grouped by, such as work or home.
type Area struct {
	ID       string  `json:"id"`
	Name     string  `json:"name"`
	Color    string  `json:"color"`
	Position float64 `json:"position"`
}

type NewArea struct {
	ID    string
	Name  string
	Color string
}

type AreaPatch struct {
	Name     *string
	Color    *string
	Position *float64
}

const areaColumns = `id::text, name, color, position`

func scanArea(row pgx.Row) (Area, error) {
	var a Area
	err := row.Scan(&a.ID, &a.Name, &a.Color, &a.Position)
	return a, err
}

func areaTaken(name string) string { return fmt.Sprintf("an area named %q already exists", name) }

func (s *Store) Areas(ctx context.Context) ([]Area, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+areaColumns+` FROM areas ORDER BY position, lower(name)`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (Area, error) { return scanArea(row) })
}

func (s *Store) CreateArea(ctx context.Context, in NewArea) (Area, error) {
	name, err := requireText(in.Name, 60, "the name")
	if err != nil {
		return Area{}, err
	}
	color, err := cleanColor(in.Color)
	if err != nil {
		return Area{}, err
	}
	a, err := scanArea(s.pool.QueryRow(ctx, `INSERT INTO areas (id, name, color, position)
		VALUES ($1, $2, $3, (SELECT COALESCE(max(position), 0) + 1 FROM areas)) RETURNING `+areaColumns,
		newID(in.ID), name, color))
	return a, mapErr(err, areaTaken(name), "")
}

func (s *Store) UpdateArea(ctx context.Context, id string, patch AreaPatch) (Area, error) {
	var u update
	var name string
	if patch.Name != nil {
		var err error
		if name, err = requireText(*patch.Name, 60, "the name"); err != nil {
			return Area{}, err
		}
		u.set("name", name)
	}
	if patch.Color != nil {
		color, err := cleanColor(*patch.Color)
		if err != nil {
			return Area{}, err
		}
		u.set("color", color)
	}
	if patch.Position != nil {
		u.set("position", *patch.Position)
	}
	if u.empty() {
		a, err := scanArea(s.pool.QueryRow(ctx, `SELECT `+areaColumns+` FROM areas WHERE id = $1`, id))
		return a, orNotFound(err, "area")
	}
	a, err := scanArea(s.pool.QueryRow(ctx, u.sql("areas", areaColumns), u.params(id)...))
	return a, mapErr(orNotFound(err, "area"), areaTaken(name), "")
}

// DeleteArea removes an area. Its tasks, events and boards stay, without an area.
func (s *Store) DeleteArea(ctx context.Context, id string) error {
	return deleteRow(ctx, s, "areas", id, "area")
}

// orNotFound turns "no rows" into a not-found error naming what was looked for.
func orNotFound(err error, what string) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return notFound(what + " not found")
	}
	return err
}

func deleteRow(ctx context.Context, s *Store, table, id, what string) error {
	tag, err := s.pool.Exec(ctx, `DELETE FROM `+table+` WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return notFound(what + " not found")
	}
	return nil
}
