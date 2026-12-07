package server

import (
	"github.com/Thrashy190/ink/internal/live"

	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

var builtApp = fstest.MapFS{
	"index.html":          {Data: []byte("<!doctype html><title>Ink</title>")},
	"assets/app-1a2b.js":  {Data: []byte("console.log(1)")},
	"favicon.svg":         {Data: []byte("<svg/>")},
	"assets/fonts/x.woff": {Data: []byte("font")},
}

func testRouter(t *testing.T, web fstest.MapFS) http.Handler {
	st := &fakeStore{}
	return NewRouter(st, fakeAuth(t, st), live.NewHub(st), testFiles(t), web)
}

func get(t *testing.T, web http.Handler, path string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	web.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	return rec
}

func TestServesTheWebApp(t *testing.T) {
	r := testRouter(t, builtApp)

	// The app's own addresses, opened directly or reloaded, get index.html
	for _, path := range []string{"/", "/notes/6f1c2a3e", "/graph"} {
		rec := get(t, r, path)
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "<title>Ink</title>") {
			t.Errorf("%s: status %d, body %q; want index.html", path, rec.Code, rec.Body)
		}
		if rec.Header().Get("Cache-Control") != "no-cache" {
			t.Errorf("%s: Cache-Control %q; index.html must be checked on every load", path, rec.Header().Get("Cache-Control"))
		}
	}

	rec := get(t, r, "/assets/app-1a2b.js")
	if rec.Code != http.StatusOK || rec.Body.String() != "console.log(1)" {
		t.Errorf("asset: status %d, body %q", rec.Code, rec.Body)
	}
	if !strings.Contains(rec.Header().Get("Cache-Control"), "immutable") {
		t.Errorf("asset: Cache-Control %q; hashed files never change", rec.Header().Get("Cache-Control"))
	}
	if rec.Header().Get("X-Frame-Options") != "DENY" || rec.Header().Get("Content-Security-Policy") == "" {
		t.Error("security headers missing")
	}
}

func TestUnknownAPIRouteIsJSON404(t *testing.T) {
	rec := get(t, testRouter(t, builtApp), "/api/nope")
	if rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), `"error"`) {
		t.Errorf("status %d, body %q; want a JSON 404, not the web app", rec.Code, rec.Body)
	}
}

func TestWebAppNotBuilt(t *testing.T) {
	rec := get(t, testRouter(t, fstest.MapFS{".gitkeep": {}}), "/")
	if rec.Code != http.StatusServiceUnavailable || !strings.Contains(rec.Body.String(), "make web") {
		t.Errorf("status %d, body %q; want a hint to build the web app", rec.Code, rec.Body)
	}
}
