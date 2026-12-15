package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/auth/social"
	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/fs"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/rnd"
)

const (
	testAdminPath      = "/api/v1/admin/sign-in"
	testGoogleSettings = `{"clientId":"web-app","clientSecret":"example-private-value","enabled":false}`
	testEnableGoogle   = `{"clientId":"web-app","enabled":true}`
	testDisableGoogle  = `{"clientId":"web-app","enabled":false}`
)

type socialAdminBrowser struct {
	*socialBrowser
	conf  *config.Config
	token string
}

// newSocialAdminBrowser uses a unique config directory and a real administrator session.
func newSocialAdminBrowser(t *testing.T) *socialAdminBrowser {
	t.Helper()
	app, router, conf := NewApiTest()
	opts := conf.Options()
	old := *opts
	t.Cleanup(func() { *opts = old; conf.SetAuthMode(conf.AuthMode()) })
	conf.SetAuthMode(config.AuthModePasswd)
	opts.ConfigPath = t.TempDir()
	opts.SiteUrl = "https://admin.example.org/"
	opts.DisableSettings = false
	opts.ReadOnly = false
	installAuthBudget(t, 100)
	t.Setenv("BRANDPRISM_PLAN", "")
	t.Setenv("BRANDPRISM_MICROSOFT_TENANT_ID", "")
	for _, id := range socialIDs {
		for _, key := range []string{"CLIENT_ID", "CLIENT_SECRET", "CLIENT_SECRET_FILE"} {
			t.Setenv("BRANDPRISM_"+strings.ToUpper(id)+"_"+key, "")
		}
	}
	s := newSocialServer(conf)
	s.register(router)
	token := AuthenticateAdmin(app, router)
	require.NotEmpty(t, token)
	deleteSessionOnCleanup(t, token)
	return &socialAdminBrowser{socialBrowser: &socialBrowser{app: app, server: s, provider: &loginProvider{subject: rnd.Base36(28)}}, conf: conf, token: token}
}

// call serves a first-party admin request and checks that private input is never reflected.
func (b *socialAdminBrowser) call(t *testing.T, method, path, body string, code int) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, b.server.origin+testAdminPath+path, strings.NewReader(body))
	req.Header.Set(header.Origin, b.server.origin)
	req.Header.Set(header.ContentType, gin.MIMEJSON)
	req.Header.Set("Accept", "application/json")
	if b.token != "" {
		header.SetAuthorization(req, b.token)
	}
	w := httptest.NewRecorder()
	b.app.ServeHTTP(w, req)
	require.Equal(t, code, w.Code, w.Body.String())
	assert.Contains(t, w.Header().Get(header.CacheControl), "no-store")
	assert.NotContains(t, w.Body.String(), "example-private-value")
	assert.NotContains(t, w.Body.String(), "clientSecret")
	return w
}

// begin starts a test including the HttpOnly browser binding and a fresh state value.
func (b *socialAdminBrowser) begin(t *testing.T) (string, *http.Cookie) {
	t.Helper()
	w := b.call(t, "POST", "/google/test", "{}", 200)
	dest, err := url.Parse(gjson.Get(w.Body.String(), "url").String())
	require.NoError(t, err)
	state := dest.Query().Get("state")
	require.Len(t, state, 43)
	return "google/callback?state=" + state + "&code=" + testSocialCode, socialCookie(t, w)
}

// TestSocialAdminAuthorization ensures only the canonical owner browser can manage private keys.
func TestSocialAdminAuthorization(t *testing.T) {
	b := newSocialAdminBrowser(t)
	owner := b.token
	b.token = ""
	b.call(t, "GET", "", "", 401)
	_, client := newOwnedClientSession(t, "config")
	b.token = client.AuthToken()
	b.call(t, "GET", "", "", 403)
	user := newAccessTestUser(t, acl.RoleAdmin.String())
	code, token := accessTestLogin(b.app.(*gin.Engine), user)
	require.Equal(t, 200, code)
	deleteSessionOnCleanup(t, token)
	b.token = token
	b.call(t, "GET", "", "", 403)
	b.token = owner
	for _, origin := range []string{"", "https://other.example.org"} {
		r := httptest.NewRequest("PUT", b.server.origin+testAdminPath+"/google", strings.NewReader(testGoogleSettings))
		r.Header.Set(header.ContentType, gin.MIMEJSON)
		header.SetAuthorization(r, b.token)
		if origin != "" {
			r.Header.Set(header.Origin, origin)
		}
		w := httptest.NewRecorder()
		b.app.ServeHTTP(w, r)
		require.Equal(t, 403, w.Code)
	}
	b.conf.Options().ReadOnly = true
	b.call(t, "PUT", "/google", testGoogleSettings, 403)
	b.conf.Options().ReadOnly = false
	b.server.hosted = true
	list := b.call(t, "GET", "", "", 200)
	assert.False(t, gjson.Get(list.Body.String(), "editable").Bool())
	b.call(t, "PUT", "/google", testGoogleSettings, 403)
	b.server.hosted = false
	b.server.managed["google"] = true
	b.call(t, "PUT", "/google", testGoogleSettings, 403)
	b.call(t, "DELETE", "/google", "", 403)
	b.call(t, "POST", "/google/test", "{}", 403)
	assert.Empty(t, b.server.local)
}

// TestSocialAdminValidation checks the fixed allowlist and exact redirect, including tenant handling.
func TestSocialAdminValidation(t *testing.T) {
	b := newSocialAdminBrowser(t)
	view := b.call(t, "GET", "", "", 200).Body.String()
	assert.True(t, gjson.Get(view, "editable").Bool())
	assert.Equal(t, b.server.origin+"/api/v1/auth/google/callback", gjson.Get(view, "providers.0.callbackUrl").String())
	b.call(t, "PUT", "/unknown", testGoogleSettings, 404)
	b.call(t, "DELETE", "/google", "{}", 404)
	b.call(t, "POST", "/google/test", "{}", 404)
	for _, body := range []string{
		"{}", "null", "[]", testGoogleSettings + "{}", testDisableGoogle,
		`{"clientId":"invalid client","clientSecret":"example-private-value"}`,
		`{"clientId":"name","clientSecret":"example-private-value","callbackUrl":"https://other.example.org"}`,
		`{"clientId":"name","clientSecret":"example-private-value","tested":true}`,
		`{"clientId":"name","clientSecret":"example-private-value","tenantId":"invalid"}`,
	} {
		b.call(t, "PUT", "/google", body, 400)
	}
	b.call(t, "PUT", "/google", strings.Repeat("x", 9000), 413)
	b.call(t, "PUT", "/microsoft", testGoogleSettings, 400)
	b.call(t, "PUT", "/microsoft", `{"clientId":"web-app","tenantId":"organizations","clientSecret":"example-private-value"}`, 400)
	b.call(t, "PUT", "/microsoft", `{"clientId":"web-app","tenantId":"41347603-b523-4d64-ba38-65cc2a869560","clientSecret":"example-private-value"}`, 200)
	b.call(t, "PUT", "/github", testGoogleSettings, 200)
	b.call(t, "PUT", "/google", testGoogleSettings, 200)
	require.Len(t, newSocialServer(b.conf).local, 3)
	b.call(t, "PUT", "/google", `{"clientId":"other"}`, 400)
	b.call(t, "PUT", "/google", testEnableGoogle, 409)
	b.call(t, "PUT", "/google", strings.Replace(testGoogleSettings, "false", "true", 1), 409)
	path, _ := b.begin(t)
	require.Contains(t, path, "callback?state=")
	listing := b.request(t, "providers", nil, "", nil)
	assert.JSONEq(t, `{"providers":[]}`, listing.Body.String())
}

// TestSocialAdminLifecycle covers the complete test, publish, restart and disable cycle.
func TestSocialAdminLifecycle(t *testing.T) {
	b := newSocialAdminBrowser(t)
	b.call(t, "PUT", "/google", testGoogleSettings, 200)
	entry := b.server.local["google"]
	entry.client = b.provider
	b.server.local["google"] = entry
	path, cookie := b.begin(t)
	aborted := b.request(t, path+"&error=access_denied", cookie, "", nil)
	assert.Contains(t, aborted.Header().Get("Location"), "result=error")
	assert.Zero(t, b.provider.exchanges)
	b.call(t, "PUT", "/google", testEnableGoogle, 409)
	path, cookie = b.begin(t)
	result := b.request(t, path, cookie, "", nil)
	assert.Equal(t, 303, result.Code)
	assert.Equal(t, "/library/admin/sign-in?result=success&test=google", result.Header().Get("Location"))
	assert.Equal(t, 1, b.provider.exchanges)
	assert.Empty(t, b.server.clients)
	assert.Empty(t, b.server.flows)
	assert.NotContains(t, result.Header().Get("Set-Cookie"), SessionCookie)
	assert.NotContains(t, b.request(t, path, cookie, "", nil).Header().Get("Location"), "result=success")
	view := b.call(t, "PUT", "/google", testEnableGoogle, 200).Body.String()
	assert.True(t, gjson.Get(view, "providers.0.enabled").Bool())
	assert.True(t, gjson.Get(view, "providers.0.tested").Bool())
	assert.JSONEq(t, `{"providers":["google"]}`, b.request(t, "providers", nil, "", nil).Body.String())
	restarted := newSocialServer(b.conf)
	require.NotNil(t, restarted.clients["google"])
	require.True(t, restarted.local["google"].Enabled)
	b.call(t, "PUT", "/google", testGoogleSettings, 409)
	pending, _ := b.begin(t)
	require.NotEmpty(t, pending)
	b.call(t, "PUT", "/google", testDisableGoogle, 200)
	assert.Empty(t, b.server.clients)
	assert.Empty(t, b.server.flows)
	b.call(t, "PUT", "/google", testEnableGoogle, 200)
	b.call(t, "PUT", "/google", testDisableGoogle, 200)
	b.call(t, "PUT", "/google", testGoogleSettings, 200)
	b.call(t, "PUT", "/google", testEnableGoogle, 409)
	b.call(t, "DELETE", "/google", "{}", 200)
	assert.Empty(t, newSocialServer(b.conf).local)
}

// staleProvider simulates a config replacement in the middle of a network round trip.
type staleProvider struct {
	*loginProvider
	update func()
}

// Exchange replaces credentials before delivering a valid provider response.
func (p *staleProvider) Exchange(ctx context.Context, code, nonce, verifier string) (social.Identity, error) {
	p.update()
	return p.loginProvider.Exchange(ctx, code, nonce, verifier)
}

// TestSocialAdminStaleCallback checks pending tests cannot certify a replacement secret or survive logout.
func TestSocialAdminStaleCallback(t *testing.T) {
	b := newSocialAdminBrowser(t)
	b.call(t, "PUT", "/google", testGoogleSettings, 200)
	for _, action := range []string{"rotate", "logout"} {
		entry := b.server.local["google"]
		entry.client = &staleProvider{loginProvider: b.provider, update: func() {
			if action == "rotate" {
				b.call(t, "PUT", "/google", testGoogleSettings, 200)
				return
			}
			sess, err := entity.FindSession(rnd.SessionID(b.token))
			require.NoError(t, err)
			require.NoError(t, sess.Delete())
		}}
		b.server.local["google"] = entry
		path, cookie := b.begin(t)
		result := b.request(t, path, cookie, "", nil)
		assert.Contains(t, result.Header().Get("Location"), "result=error")
		assert.Empty(t, b.server.local["google"].TestedURL)
	}
}

// TestSocialSettingsStore checks that credentials are private and failed storage is never overwritten.
func TestSocialSettingsStore(t *testing.T) {
	b := newSocialAdminBrowser(t)
	b.call(t, "PUT", "/google", testGoogleSettings, 200)
	entry := b.server.local["google"]
	entry.Enabled = true
	entry.TestedURL = b.server.callbackURL("google")
	require.True(t, b.server.publish("google", entry))
	dir := b.server.store.dir
	file := filepath.Join(dir, socialFile)
	key := filepath.Join(dir, socialKey)
	raw, err := os.ReadFile(file)
	require.NoError(t, err)
	assert.NotContains(t, string(raw), entry.Secret)
	assert.NotContains(t, string(raw), entry.ClientID)
	if runtime.GOOS != "windows" {
		for _, path := range []string{dir, file, key} {
			st, err := os.Stat(path)
			require.NoError(t, err)
			assert.Zero(t, st.Mode().Perm()&0077)
		}
	}
	t.Run("CallbackMoved", func(t *testing.T) {
		b.conf.Options().SiteUrl = b.server.origin + "/moved/"
		defer func() { b.conf.Options().SiteUrl = b.server.origin + "/" }()
		moved := newSocialServer(b.conf)
		assert.Empty(t, moved.clients)
		assert.False(t, moved.local["google"].Enabled)
		assert.Empty(t, moved.local["google"].TestedURL)
	})
	t.Run("InvalidOperatorOverride", func(t *testing.T) {
		t.Setenv("BRANDPRISM_GOOGLE_CLIENT_ID", "operator-app")
		broken := newSocialServer(b.conf)
		assert.True(t, broken.managed["google"])
		assert.Empty(t, broken.clients)
		t.Setenv("BRANDPRISM_GOOGLE_CLIENT_SECRET", "operator-private")
		fixed := newSocialServer(b.conf)
		assert.NotNil(t, fixed.clients["google"])
		admin := fixed.statusView()["providers"].([]socialAdminStatus)[0]
		assert.True(t, admin.Managed)
		assert.Empty(t, admin.ClientID)
	})
	t.Run("TamperedCiphertext", func(t *testing.T) {
		copy := append([]byte(nil), raw...)
		copy[len(copy)-1] ^= 1
		require.NoError(t, os.WriteFile(file, copy, fs.ModeSecretFile))
		invalid := newSocialServer(b.conf)
		assert.True(t, invalid.storeFailed)
		assert.Empty(t, invalid.clients)
		assert.False(t, invalid.editable())
		b.call(t, "DELETE", "/google", "", 500)
		assert.True(t, b.server.local["google"].Enabled)
		require.NoError(t, os.WriteFile(file, raw, fs.ModeSecretFile))
	})
	t.Run("MissingKey", func(t *testing.T) {
		require.NoError(t, os.Rename(key, key+".unavailable"))
		assert.True(t, newSocialServer(b.conf).storeFailed)
		require.NoFileExists(t, key)
		b.call(t, "DELETE", "/google", "", 500)
	})
}
