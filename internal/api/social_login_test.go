package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/pquerna/otp/totp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
	"golang.org/x/oauth2"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/auth/social"
	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/rnd"
)

const testSocialCode = "example-social-authorization-code"

// loginProvider records the original bindings and returns one stable test identity.
type loginProvider struct {
	subject, nonce, verifier string
	exchanges                int
}

// AuthURL sends the test browser to a simulated identity provider.
func (p *loginProvider) AuthURL(state, nonce, verifier string) string {
	p.nonce, p.verifier = nonce, verifier
	return "https://identity.example.org/?state=" + url.QueryEscape(state)
}

// Exchange requires the same PKCE verifier and nonce as the original redirect.
func (p *loginProvider) Exchange(_ context.Context, code, nonce, verifier string) (social.Identity, error) {
	p.exchanges++
	if code != testSocialCode || nonce != p.nonce || verifier != p.verifier {
		return social.Identity{}, errors.New("private provider response")
	}
	return social.Identity{Provider: "google", Issuer: "https://accounts.google.com", Subject: p.subject}, nil
}

type socialBrowser struct {
	app      http.Handler
	server   *socialServer
	provider *loginProvider
}

// newSocialBrowser creates an isolated provider registry on the API test router.
func newSocialBrowser(t *testing.T) *socialBrowser {
	t.Helper()
	app, router, conf := NewApiTest()
	mode, site := conf.AuthMode(), conf.Options().SiteUrl
	t.Cleanup(func() { conf.SetAuthMode(mode); conf.Options().SiteUrl = site })
	conf.SetAuthMode(config.AuthModePasswd)
	conf.Options().SiteUrl = "https://workspace.example.org/"
	installAuthBudget(t, 100)
	for _, id := range socialIDs {
		for _, key := range []string{"CLIENT_ID", "CLIENT_SECRET", "CLIENT_SECRET_FILE"} {
			t.Setenv("BRANDPRISM_"+strings.ToUpper(id)+"_"+key, "")
		}
	}
	s := newSocialServer(conf)
	p := &loginProvider{subject: rnd.Base36(28)}
	s.clients["google"] = p
	s.register(router)
	return &socialBrowser{app: app, server: s, provider: p}
}

// request serves a browser request and checks that provider secrets stay server-side.
func (b *socialBrowser) request(t *testing.T, path string, cookie *http.Cookie, origin string, body any) *httptest.ResponseRecorder {
	t.Helper()
	method, content := http.MethodGet, ""
	if body != nil {
		payload, err := json.Marshal(body)
		require.NoError(t, err)
		method, content = http.MethodPost, string(payload)
	}
	req := httptest.NewRequest(method, b.server.origin+b.server.base+path, strings.NewReader(content))
	if cookie != nil {
		req.AddCookie(cookie)
	}
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	w := httptest.NewRecorder()
	b.app.ServeHTTP(w, req)
	for _, secret := range []string{b.provider.subject, b.provider.verifier, testSocialCode, accessTestPassword, "private provider response"} {
		if secret != "" {
			assert.NotContains(t, w.Header().Get("Location"), secret)
			assert.NotContains(t, w.Body.String(), secret)
		}
	}
	return w
}

// socialCookie extracts the active cookie even if the response also deleted a prior one.
func socialCookie(t *testing.T, w *httptest.ResponseRecorder) *http.Cookie {
	t.Helper()
	for _, cookie := range w.Result().Cookies() {
		if cookie.Name == "__Host-bp-login-google" && cookie.Value != "" {
			assert.True(t, cookie.HttpOnly && cookie.Secure)
			assert.Equal(t, http.SameSiteLaxMode, cookie.SameSite)
			assert.Empty(t, cookie.Domain)
			assert.Equal(t, "/", cookie.Path)
			assert.Len(t, cookie.Value, 43)
			return cookie
		}
	}
	t.Fatal("missing sign-in cookie")
	return nil
}

// start follows the authorization redirect and captures the browser-bound state.
func (b *socialBrowser) start(t *testing.T) (string, *http.Cookie) {
	t.Helper()
	w := b.request(t, "google/login", nil, "", nil)
	require.Equal(t, http.StatusSeeOther, w.Code)
	u, err := w.Result().Location()
	require.NoError(t, err)
	require.Equal(t, "identity.example.org", u.Host)
	state := u.Query().Get("state")
	cookie := socialCookie(t, w)
	require.Len(t, state, 43)
	assert.NotEqual(t, state, cookie.Value)
	assert.NotEmpty(t, b.provider.nonce)
	assert.Len(t, b.provider.verifier, 43)
	assert.NotEqual(t, b.provider.verifier, b.provider.nonce)
	return state, cookie
}

// callback follows a successful callback and verifies rotation before the local step.
func (b *socialBrowser) callback(t *testing.T, step string) (map[string]string, *http.Cookie) {
	t.Helper()
	state, cookie := b.start(t)
	w := b.request(t, "google/callback?state="+state+"&code="+testSocialCode, cookie, "", nil)
	require.Equal(t, http.StatusSeeOther, w.Code)
	u, err := w.Result().Location()
	require.NoError(t, err)
	require.Equal(t, b.server.login, u.Path)
	require.Empty(t, u.Host)
	q := u.Query()
	require.Equal(t, "google", q.Get("social"))
	require.Equal(t, step, q.Get("step"))
	flow := q.Get("flow")
	require.Len(t, flow, 43)
	next := socialCookie(t, w)
	assert.NotEqual(t, state, flow)
	assert.NotEqual(t, cookie.Value, next.Value)
	assert.NotContains(t, u.String(), next.Value)
	assert.Contains(t, w.Header().Get("Cache-Control"), "no-store")
	return map[string]string{"step": step, "flow": flow}, next
}

// TestSocialLogin exercises local password confirmation and subsequent passwordless sign-in.
func TestSocialLogin(t *testing.T) {
	b := newSocialBrowser(t)
	u := newAccessTestUser(t, acl.RoleAdmin.String())
	t.Cleanup(func() { assert.NoError(t, entity.DeleteSocialLinks(u.UserUID)) })
	origin := b.server.origin
	t.Run("Providers", func(t *testing.T) {
		w := b.request(t, "providers", nil, "", nil)
		require.Equal(t, http.StatusOK, w.Code)
		assert.JSONEq(t, `{"providers":["google"]}`, w.Body.String())
	})
	t.Run("WrongHost", func(t *testing.T) {
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "https://other.example.org"+b.server.base+"google/login", nil)
		req.Header.Set("Accept", "application/json")
		b.app.ServeHTTP(w, req)
		assert.Equal(t, http.StatusNotFound, w.Code)
		assert.Empty(t, w.Header().Get("Location"))
		assert.Empty(t, w.Header().Get("Set-Cookie"))
	})
	t.Run("WrongPasswordConsumesFlow", func(t *testing.T) {
		body, cookie := b.callback(t, "connect")
		body["username"], body["password"] = u.UserName, "wrong-password"
		w := b.request(t, "google/complete", cookie, origin, body)
		require.Equal(t, http.StatusUnauthorized, w.Code)
		assert.NotContains(t, w.Body.String(), u.UserName)
		body["password"] = accessTestPassword
		retry := b.request(t, "google/complete", cookie, origin, body)
		assert.Equal(t, http.StatusUnauthorized, retry.Code)
		assert.JSONEq(t, w.Body.String(), retry.Body.String())
	})
	t.Run("ConnectSignInAndRevoke", func(t *testing.T) {
		var prior string
		for _, step := range []string{"connect", "finish"} {
			body, cookie := b.callback(t, step)
			if step == "connect" {
				body["username"], body["password"] = u.UserName, accessTestPassword
			}
			w := b.request(t, "google/complete", cookie, origin, body)
			require.Equal(t, http.StatusOK, w.Code)
			assert.Contains(t, w.Header().Get("Cache-Control"), "no-store")
			token := gjson.Get(w.Body.String(), "access_token").String()
			require.NotEmpty(t, token)
			assert.NotEqual(t, prior, token)
			prior = token
			session, err := entity.FindSession(rnd.SessionID(token))
			require.NoError(t, err)
			assert.Equal(t, u.UserUID, session.UserUID)
			replay := b.request(t, "google/complete", cookie, origin, body)
			assert.Equal(t, http.StatusUnauthorized, replay.Code)
			assert.NotContains(t, replay.Body.String(), "access_token")
		}
		body, cookie := b.callback(t, "finish")
		require.NoError(t, entity.DeleteSocialLinks(u.UserUID))
		revoked := b.request(t, "google/complete", cookie, origin, body)
		assert.Equal(t, http.StatusUnauthorized, revoked.Code)
		assert.NotContains(t, revoked.Body.String(), "access_token")
	})
}

func TestSocialLoginCallback(t *testing.T) {
	b := newSocialBrowser(t)
	b.server.clients["github"] = b.provider
	state, cookie := b.start(t)
	query := "?state=" + state + "&code=" + testSocialCode
	wrongCookie := *cookie
	wrongCookie.Value = oauth2.GenerateVerifier()
	other := *cookie
	other.Name = b.server.cookie("github", "", 0).Name
	for _, tc := range []struct {
		name, path string
		cookie     *http.Cookie
	}{
		{"MissingCookie", "google/callback" + query, nil},
		{"WrongBrowser", "google/callback" + query, &wrongCookie},
		{"WrongState", "google/callback?state=" + oauth2.GenerateVerifier() + "&code=" + testSocialCode, cookie},
		{"ProviderMixup", "github/callback" + query, &other},
		{"DuplicateState", "google/callback" + query + "&state=" + state, cookie},
		{"DuplicateCode", "google/callback" + query + "&code=other", cookie},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := b.request(t, tc.path, tc.cookie, "", nil)
			assert.Equal(t, http.StatusSeeOther, w.Code)
			assert.Contains(t, w.Header().Get("Location"), "step=error")
			assert.NotContains(t, w.Header().Get("Location"), "flow=")
			assert.Zero(t, b.provider.exchanges)
		})
	}
	t.Run("Replay", func(t *testing.T) {
		state, cookie := b.start(t)
		callback := "google/callback?state=" + state + "&code=" + testSocialCode
		first := b.request(t, callback, cookie, "", nil)
		require.Contains(t, first.Header().Get("Location"), "flow=")
		replay := b.request(t, callback, cookie, "", nil)
		assert.NotContains(t, replay.Header().Get("Location"), "flow=")
		assert.Equal(t, 1, b.provider.exchanges)
	})
	t.Run("ProviderError", func(t *testing.T) {
		before := b.provider.exchanges
		state, cookie := b.start(t)
		w := b.request(t, "google/callback?state="+state+"&code=invalid", cookie, "", nil)
		assert.NotContains(t, w.Header().Get("Location"), "flow=")
		assert.Equal(t, before+1, b.provider.exchanges)
	})
}

func TestSocialLoginComplete(t *testing.T) {
	b := newSocialBrowser(t)
	u := newAccessTestUser(t, acl.RoleAdmin.String())
	t.Cleanup(func() { assert.NoError(t, entity.DeleteSocialLinks(u.UserUID)) })
	for _, tc := range []struct {
		name, origin string
		sendCookie   bool
		status       int
	}{
		{"MissingOrigin", "", true, http.StatusForbidden},
		{"CrossOrigin", "https://other.example.org", true, http.StatusForbidden},
		{"MissingCookie", b.server.origin, false, http.StatusUnauthorized},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body, cookie := b.callback(t, "connect")
			body["username"], body["password"] = u.UserName, accessTestPassword
			if !tc.sendCookie {
				cookie = nil
			}
			w := b.request(t, "google/complete", cookie, tc.origin, body)
			assert.Equal(t, tc.status, w.Code)
			assert.NotContains(t, w.Body.String(), "access_token")
		})
	}
}

// activateLoginTOTP enrolls a fresh authenticator for the temporary test account.
func activateLoginTOTP(t *testing.T, u *entity.User) *entity.Passcode {
	t.Helper()
	key, err := totp.Generate(totp.GenerateOpts{Issuer: "BrandPrism", AccountName: u.UserName})
	require.NoError(t, err)
	passcode, err := entity.NewPasscode(u.UserUID, key.URL(), rnd.RecoveryCode())
	require.NoError(t, err)
	passcode.VerifiedAt = entity.TimeStamp()
	require.NoError(t, passcode.Create())
	t.Cleanup(func() { entity.UnscopedDb().Unscoped().Delete(&entity.Passcode{}, "uid = ?", u.UserUID) })
	_, err = entity.FindUserByUID(u.UserUID).ActivatePasscode()
	require.NoError(t, err)
	return passcode
}

// TestSocialLoginMFA verifies local second factors at linking and every subsequent login.
func TestSocialLoginMFA(t *testing.T) {
	t.Run("Connect", func(t *testing.T) {
		b := newSocialBrowser(t)
		u := newAccessTestUser(t, acl.RoleAdmin.String())
		t.Cleanup(func() { assert.NoError(t, entity.DeleteSocialLinks(u.UserUID)) })
		passcode := activateLoginTOTP(t, u)
		for _, invalid := range []string{"", "xxxxxx"} {
			body, cookie := b.callback(t, "connect")
			body["username"], body["password"], body["passcode"] = u.UserName, accessTestPassword, invalid
			w := b.request(t, "google/complete", cookie, b.server.origin, body)
			require.Equal(t, http.StatusUnauthorized, w.Code)
			assert.NotContains(t, w.Body.String(), "access_token")
		}
		body, cookie := b.callback(t, "connect")
		code, err := passcode.GenerateCode()
		require.NoError(t, err)
		body["username"], body["password"], body["passcode"] = u.UserName, accessTestPassword, code
		w := b.request(t, "google/complete", cookie, b.server.origin, body)
		require.Equal(t, http.StatusOK, w.Code)
		assert.NotEmpty(t, gjson.Get(w.Body.String(), "access_token").String())
		body, cookie = b.callback(t, "passcode")
		body["step"] = "finish"
		w = b.request(t, "google/complete", cookie, b.server.origin, body)
		require.Equal(t, http.StatusUnauthorized, w.Code)
		assert.NotContains(t, w.Body.String(), "access_token")
	})
	t.Run("EnabledDuringSignIn", func(t *testing.T) {
		b := newSocialBrowser(t)
		u := newAccessTestUser(t, acl.RoleAdmin.String())
		t.Cleanup(func() { assert.NoError(t, entity.DeleteSocialLinks(u.UserUID)) })
		body, cookie := b.callback(t, "connect")
		body["username"], body["password"] = u.UserName, accessTestPassword
		w := b.request(t, "google/complete", cookie, b.server.origin, body)
		require.Equal(t, http.StatusOK, w.Code)

		body, cookie = b.callback(t, "finish")
		passcode := activateLoginTOTP(t, u)
		w = b.request(t, "google/complete", cookie, b.server.origin, body)
		require.Equal(t, http.StatusUnauthorized, w.Code)
		assert.NotContains(t, w.Body.String(), "access_token")

		body, cookie = b.callback(t, "passcode")
		w = b.request(t, "google/complete", cookie, b.server.origin, body)
		require.Equal(t, http.StatusUnauthorized, w.Code)
		assert.NotContains(t, w.Body.String(), "access_token")

		body, cookie = b.callback(t, "passcode")
		code, err := passcode.GenerateCode()
		require.NoError(t, err)
		body["passcode"] = code
		w = b.request(t, "google/complete", cookie, b.server.origin, body)
		require.Equal(t, http.StatusOK, w.Code)
		token := gjson.Get(w.Body.String(), "access_token").String()
		require.NotEmpty(t, token)
		session, err := entity.FindSession(rnd.SessionID(token))
		require.NoError(t, err)
		assert.Equal(t, u.UserUID, session.UserUID)
		assert.Equal(t, authn.Method2FA.String(), session.AuthMethod)
		assert.Equal(t, authn.ProviderSocial.String(), session.AuthProvider)
	})
}
