// Package storetest opens a real store for tests in other packages, in a throwaway schema of the database named by
// INK_TEST_DATABASE_URL. Without that variable the test is skipped. (The store's own tests have a copy of this in
// store_test.go: they cannot import this package without an import cycle.)
package storetest

import (
	"context"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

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
