// Package storetest opens a real store for tests in other packages, in a throwaway schema of the database named by
// INK_TEST_DATABASE_URL. Without that variable the test is skipped. (The store's own tests have a copy of this in
// store_test.go: they cannot import this package without an import cycle.)
package storetest

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/Thrashy190/ink/internal/store"
)

func Open(t *testing.T) *store.Store {
	t.Helper()
	url := os.Getenv("INK_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("set INK_TEST_DATABASE_URL to run the Postgres tests")
	}
	ctx := context.Background()
	schema := fmt.Sprintf("ink_test_%d", time.Now().UnixNano())

	admin, err := pgx.Connect(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	// The first migration creates pg_trgm in the first schema on the search path: in a test, its own schema, which is
	// dropped afterwards and takes the extension along while tests in other packages still use it. On a fresh
	// database (as in CI) they failed with "operator class gin_trgm_ops does not exist". Keep it in public instead.
	if _, err := admin.Exec(ctx, "CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public"); err != nil && !createdMeanwhile(err) {
		t.Fatal(err)
	}
	if _, err := admin.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = admin.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE")
		_ = admin.Close(context.Background())
	})

	sep := "?"
	if strings.Contains(url, "?") {
		sep = "&"
	}
	st, err := store.Open(ctx, url+sep+"search_path="+schema+",public")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(st.Close)
	if err := st.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	return st
}

// createdMeanwhile says whether err comes from another test creating the same extension at the same moment.
func createdMeanwhile(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && (pgErr.Code == "23505" || pgErr.Code == "42710")
}
