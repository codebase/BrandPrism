package service

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDiscover(t *testing.T) {
	t.Run("Empty", func(t *testing.T) {
		r, err := Discover("", "", "", "")

		assert.Equal(t, err.Error(), "service URL is empty")
		assert.Equal(t, "", r.AccName)
		assert.Equal(t, "", r.AccType)
		assert.Equal(t, "", r.AccURL)
		assert.Equal(t, "", r.AccUser)
		assert.Equal(t, "", r.AccPass)
	})
	t.Run("Invalid", func(t *testing.T) {
		r, err := Discover("xxx", "", "", "")

		assert.Equal(t, err.Error(), "could not connect")
		assert.Equal(t, "", r.AccName)
		assert.Equal(t, "", r.AccType)
		assert.Equal(t, "", r.AccURL)
		assert.Equal(t, "", r.AccUser)
		assert.Equal(t, "", r.AccPass)
	})
	t.Run("UnsupportedScheme", func(t *testing.T) {
		r, err := Discover("ftp://example.com/", "", "", "")

		assert.Equal(t, err.Error(), "unsupported service URL scheme")
		assert.Equal(t, "", r.AccName)
		assert.Equal(t, "", r.AccType)
		assert.Equal(t, "", r.AccURL)
		assert.Equal(t, "", r.AccUser)
		assert.Equal(t, "", r.AccPass)
	})
	t.Run("InvalidServicesCIDR", func(t *testing.T) {
		r, err := Discover("http://dummy-webdav/", "", "", "not-a-cidr")

		assert.Error(t, err)
		assert.Equal(t, "", r.AccName)
		assert.Equal(t, "", r.AccType)
		assert.Equal(t, "", r.AccURL)
		assert.Equal(t, "", r.AccUser)
		assert.Equal(t, "", r.AccPass)
	})

	t.Run("WebDAV", func(t *testing.T) {
		original := lookupIP
		t.Cleanup(func() { lookupIP = original })
		queries := 0
		lookupIP = func(_ context.Context, _, host string) ([]netip.Addr, error) {
			assert.Equal(t, "dav.example.test", host)
			queries++
			return []netip.Addr{netip.MustParseAddr("127.0.0.1")}, nil
		}
		var host string
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			assert.Equal(t, host, r.Host)
			assert.Equal(t, "PROPFIND", r.Method)
			assert.Equal(t, "1", r.Header.Get("Depth"))
			name, pwd, ok := r.BasicAuth()
			assert.True(t, ok)
			assert.Equal(t, "admin", name)
			assert.Equal(t, "fixture", pwd)
			if r.URL.Path != "/Photos/" && r.URL.Path != "/webdav/" {
				http.NotFound(w, r)
				return
			}
			w.WriteHeader(http.StatusMultiStatus)
		}))
		defer server.Close()
		_, port, err := net.SplitHostPort(server.Listener.Addr().String())
		require.NoError(t, err)
		host = net.JoinHostPort("dav.example.test", port)
		for _, tt := range []struct{ path, user, pass, expected string }{
			{"admin:fixture@" + host + "/Photos/", "", "", "/Photos/"},
			{"admin@" + host + "/Photos/", "", "fixture", "/Photos/"},
			{host + "/Photos/", "admin", "fixture", "/Photos/"},
			{host + "/", "admin", "fixture", "/webdav/"},
		} {
			queries = 0
			r, err := Discover("http://"+tt.path, tt.user, tt.pass, "127.0.0.1")
			require.NoError(t, err)
			assert.Equal(t, 1, queries)
			assert.Equal(t, "webdav", r.AccType)
			assert.Equal(t, "http://"+host+tt.expected, r.AccURL)
			assert.Equal(t, "admin", r.AccUser)
			assert.Equal(t, "fixture", r.AccPass)
			assert.NotEmpty(t, r.AccName)
		}
	})
	t.Run("KnownDomain", func(t *testing.T) {
		// Check built-in domain selection without a live account.
		for _, h := range Heuristics {
			if h.Type == Facebook {
				assert.True(t, h.MatchDomain("www.facebook.com"))
				assert.False(t, h.MatchDomain("dav.example.test"))
				return
			}
		}
		t.Fatal("missing domain heuristic")
	})
}

func TestDiscoverPolicy(t *testing.T) {
	t.Run("BlockedBeforeDial", func(t *testing.T) {
		oldDial := dialContext
		t.Cleanup(func() { dialContext = oldDial })
		dialContext = func(context.Context, string, string) (net.Conn, error) {
			t.Error("blocked destination was dialed")
			return nil, errServiceHostNotAllowed
		}
		for _, target := range []string{"http://127.0.0.1", "http://[::1]/", "http://192.168.0.1", "https://[fc00::1]", "https://203.0.113.10:99999/"} {
			_, err := Discover(target, "", "", "")
			require.Error(t, err)
		}
		_, err := Discover("https://user:fixture@dav.example.test:invalid/", "", "", "")
		require.Error(t, err)
		assert.NotContains(t, err.Error(), "fixture")
	})
	t.Run("Redirect", func(t *testing.T) {
		target := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Error("redirect was followed") }))
		defer target.Close()
		srv := httptest.NewServer(http.RedirectHandler(target.URL, http.StatusFound))
		defer srv.Close()
		_, err := Discover(srv.URL, "", "", "127.0.0.1")
		require.Error(t, err)
	})
}
