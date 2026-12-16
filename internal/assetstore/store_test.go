package assetstore

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

// emptyEnvironment isolates the fixtures from the operator's real storage environment.
func emptyEnvironment(t *testing.T) {
	t.Helper()
	t.Setenv("BRANDPRISM_ASSET_STORAGE", "")
	for _, name := range []string{"ENDPOINT", "REGION", "BUCKET", "PREFIX", "PATH_STYLE", "ACCESS_KEY_ID_FILE", "SECRET_ACCESS_KEY_FILE", "SESSION_TOKEN_FILE"} {
		t.Setenv("BRANDPRISM_S3_"+name, "")
	}
}

// testStore provisions only temporary secrets and a loopback service.
func testStore(t *testing.T, handler http.HandlerFunc) *Store {
	t.Helper()
	emptyEnvironment(t)
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	t.Setenv("BRANDPRISM_ASSET_STORAGE", "s3")
	t.Setenv("BRANDPRISM_S3_ENDPOINT", srv.URL+"/")
	t.Setenv("BRANDPRISM_S3_REGION", "us-east-1")
	t.Setenv("BRANDPRISM_S3_BUCKET", "qa-assets")
	t.Setenv("BRANDPRISM_S3_PATH_STYLE", "true")
	dir := t.TempDir()
	for k, value := range map[string]string{"ACCESS_KEY_ID": "test-client", "SECRET_ACCESS_KEY": "fixture-only", "SESSION_TOKEN": "first-test-token"} {
		name := filepath.Join(dir, k)
		if err := os.WriteFile(name, []byte(value+"\n"), 0600); err != nil {
			t.Fatal(err)
		}
		t.Setenv("BRANDPRISM_S3_"+k+"_FILE", name)
	}
	s, err := Current()
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// TestCurrent checks explicit opt-in, private destinations and fail-closed validation.
func TestCurrent(t *testing.T) {
	emptyEnvironment(t)
	local, err := Current()
	if err != nil || local.Backend != "local" || local.Binding() != "" {
		t.Fatal("default storage")
	}
	t.Setenv("BRANDPRISM_ASSET_STORAGE", "s3")
	if _, err = Current(); !errors.Is(err, errConfig) {
		t.Fatal("missing bucket accepted")
	}
	s := testStore(t, func(http.ResponseWriter, *http.Request) { t.Error("unexpected request") })
	if s.Backend != "s3" || len(s.Binding()) != 32 {
		t.Fatal("unexpected configuration")
	}
	original := s.Binding()
	s.Backend = "local"
	again, err := Current()
	if err != nil || again.Backend != "s3" || again.client != s.client {
		t.Fatal("mutable client cache")
	}
	for _, bad := range []struct{ name, value string }{
		{"ASSET_STORAGE", "s-three"}, {"S3_BUCKET", "../test"}, {"S3_BUCKET", "192.0.2.1"}, {"S3_BUCKET", "bad..example"}, {"S3_BUCKET", "arn:aws:something"},
		{"S3_REGION", "us/east"}, {"S3_PREFIX", "../outside"}, {"S3_PREFIX", "assets//nested"}, {"S3_PREFIX", "other%2Fprefix"},
		{"S3_PATH_STYLE", "no"}, {"S3_ENDPOINT", "http://storage.example.org"}, {"S3_ENDPOINT", "https://name:secret@storage.example.org"},
		{"S3_ENDPOINT", "https://storage.example.org?token=secret"}, {"S3_ENDPOINT", "https://storage.example.org/extra"},
		{"S3_ENDPOINT", "http://localhost"}, {"S3_ENDPOINT", "//storage.example.org"}, {"S3_ENDPOINT", "https://storage.example.org:65536"},
		{"S3_SECRET_ACCESS_KEY_FILE", "relative/path"}, {"S3_ACCESS_KEY_ID_FILE", t.TempDir()}, {"S3_SESSION_TOKEN_FILE", filepath.Join(t.TempDir(), "missing")},
	} {
		t.Run(bad.name, func(t *testing.T) {
			t.Setenv("BRANDPRISM_"+bad.name, bad.value)
			if _, e := Current(); e != errConfig {
				t.Fatalf("invalid %s accepted or error not sanitized", bad.name)
			}
		})
	}
	t.Setenv("BRANDPRISM_ASSET_STORAGE", "local")
	still, err := Current()
	if err != nil || still.Binding() != original || still.Backend != "local" {
		t.Fatal("local switch lost read access")
	}
	t.Setenv("BRANDPRISM_S3_PREFIX", "shared/tenant")
	changed, err := Current()
	if err != nil || changed.Binding() == original {
		t.Fatal("changed storage location reused binding")
	}
	t.Setenv("BRANDPRISM_S3_ENDPOINT", "")
	t.Setenv("BRANDPRISM_S3_PATH_STYLE", "false")
	if _, err = Current(); err != nil {
		t.Fatal("standard S3 rejected")
	}
}

// TestSecret rejects malformed values without disclosing the key file or bytes.
func TestSecret(t *testing.T) {
	file := filepath.Join(t.TempDir(), "key")
	for _, value := range []string{"", " \n", "value\nother", "not\x00printable", strings.Repeat("x", 8193)} {
		if err := os.WriteFile(file, []byte(value), 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := secret(file); err != errConfig {
			t.Error("invalid key accepted or leaked")
		}
	}
	if got, err := origin("http://[::1]:9000/"); err != nil || got != "http://[::1]:9000" {
		t.Fatal("IPv6 loopback rejected")
	}
}

// TestPrivateRequests checks key rotation, request signing, paths and redirect isolation.
func TestPrivateRequests(t *testing.T) {
	var signed, redirected atomic.Int32
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { redirected.Add(1) }))
	defer other.Close()
	s := testStore(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/qa-assets/brandprism/asset/version" || r.Method != "DELETE" || !strings.Contains(r.Header.Get("Authorization"), "AWS4-HMAC-SHA256 Credential=test-client/") {
			t.Error("unexpected or unsigned request")
		}
		attempt := signed.Add(1)
		if attempt == 1 {
			if r.Header.Get("X-Amz-Security-Token") != "first-test-token" {
				t.Error("session token not sent")
			}
			w.WriteHeader(204)
			return
		}
		if r.Header.Get("X-Amz-Security-Token") != "rotated-test-token" {
			t.Error("stale session token")
		}
		http.Redirect(w, r, other.URL, http.StatusTemporaryRedirect)
	})
	ctx := t.Context()
	for _, key := range []string{"a/../b", "a%2fb/c", "/absolute", "a\\b", "x/y/z", "../x"} {
		if err := s.Delete(ctx, key); err != errInvalid {
			t.Fatal("unsafe key accepted")
		}
	}
	if err := s.Delete(ctx, "asset/version"); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(os.Getenv("BRANDPRISM_S3_SESSION_TOKEN_FILE"), []byte("rotated-test-token"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := s.Delete(ctx, "asset/version"); err != errUnavailable || redirected.Load() != 0 {
		t.Fatal("redirect followed or unmasked error")
	}
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	if err := s.Delete(canceled, "asset/version"); !errors.Is(err, context.Canceled) {
		t.Fatal("cancellation lost")
	}
	if err := os.WriteFile(os.Getenv("BRANDPRISM_S3_SECRET_ACCESS_KEY_FILE"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	if err := s.Delete(ctx, "asset/version"); err == nil || signed.Load() != 2 {
		t.Fatal("invalid credentials did not fail closed")
	}
}

// TestUnavailableObject ensures service responses cannot disclose storage details.
func TestUnavailableObject(t *testing.T) {
	s := testStore(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(403)
		_, _ = io.WriteString(w, `<Error><Code>AccessDenied</Code><Message>private-bucket</Message></Error>`)
	})
	_, err := s.Open(t.Context(), "asset/version", 1, strings.Repeat("a", 64))
	if err != errUnavailable {
		t.Fatal("raw storage error")
	}
}
