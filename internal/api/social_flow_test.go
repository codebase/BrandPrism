package api

import (
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"

	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/internal/photoprism/get"
)

// TestSocialSettings checks configuration isolation, including a subdirectory installation.
func TestSocialSettings(t *testing.T) {
	newSocialBrowser(t)
	conf := get.Config()
	conf.Options().SiteUrl = "https://workspace.example.org/studio/"
	t.Setenv("BRANDPRISM_GOOGLE_CLIENT_ID", "web-client")
	path := filepath.Join(t.TempDir(), "credential")
	require.NoError(t, os.WriteFile(path, []byte("local-example\n"), 0600))
	t.Setenv("BRANDPRISM_GOOGLE_CLIENT_SECRET_FILE", path)
	t.Setenv("BRANDPRISM_MICROSOFT_CLIENT_ID", "client")
	t.Setenv("BRANDPRISM_MICROSOFT_CLIENT_SECRET", "local-example")
	t.Setenv("BRANDPRISM_MICROSOFT_TENANT_ID", "common")
	s := newSocialServer(conf)
	require.Len(t, s.clients, 1)
	require.NotNil(t, s.clients["google"])
	external, err := url.Parse(s.clients["google"].AuthURL(oauth2.GenerateVerifier(), oauth2.GenerateVerifier(), oauth2.GenerateVerifier()))
	require.NoError(t, err)
	assert.Equal(t, "https://workspace.example.org/studio/api/v1/auth/google/callback", external.Query().Get("redirect_uri"))
	assert.NotContains(t, external.String(), "local-example")
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("GET", conf.SiteUrl(), nil)
	require.True(t, s.available(c))
	conf.SetAuthMode(config.AuthModePublic)
	assert.False(t, s.available(c))
	conf.SetAuthMode(config.AuthModePasswd)
	conf.Options().SiteUrl = "http://workspace.example.org/studio/"
	assert.False(t, s.available(c))
	assert.Empty(t, newSocialServer(conf).clients)
	conf.Options().SiteUrl = "http://localhost:24671/"
	require.Len(t, newSocialServer(conf).clients, 1)
	t.Setenv("BRANDPRISM_GOOGLE_CLIENT_SECRET", "conflict")
	assert.Empty(t, newSocialServer(conf).clients)
	t.Setenv("BRANDPRISM_GOOGLE_CLIENT_SECRET", "")
	t.Setenv("BRANDPRISM_GOOGLE_CLIENT_SECRET_FILE", path+".missing")
	assert.Empty(t, newSocialServer(conf).clients)
}

// TestSocialLoopbackCookies uses browser path matching for both local sign-in and account linking.
func TestSocialLoopbackCookies(t *testing.T) {
	for _, id := range socialIDs {
		for _, step := range []string{"finish", "link"} {
			t.Run(id+"/"+step, func(t *testing.T) {
				s := &socialServer{base: "/studio/api/v1/auth/", flows: make(map[string]socialFlow)}
				jar, err := cookiejar.New(nil)
				require.NoError(t, err)
				request := func(method, path string) (*gin.Context, *httptest.ResponseRecorder) {
					w := httptest.NewRecorder()
					c, _ := gin.CreateTestContext(w)
					c.Params = gin.Params{{Key: "provider", Value: id}}
					c.Request = httptest.NewRequest(method, "http://127.0.0.1:2342"+s.base+path, nil)
					for _, cookie := range jar.Cookies(c.Request.URL) {
						c.Request.AddCookie(cookie)
					}
					return c, w
				}
				method, initial, final := "GET", id+"/login", id+"/complete"
				if step == "link" {
					method, initial, final = "POST", "account/"+id+"/start", "account/"+id+"/confirm"
				}
				start, result := request(method, initial)
				challenge := s.issue(start, socialFlow{provider: id, step: "callback"})
				require.NotNil(t, challenge)
				jar.SetCookies(start.Request.URL, result.Result().Cookies())

				callback, result := request("GET", id+"/callback")
				_, ok := s.take(callback, challenge.state, "callback")
				require.True(t, ok)
				proof := s.issue(callback, socialFlow{provider: id, step: step})
				require.NotNil(t, proof)
				assert.NotEqual(t, challenge.state, proof.state)
				assert.Empty(t, proof.nonce)
				assert.Empty(t, proof.verifier)
				jar.SetCookies(callback.Request.URL, result.Result().Cookies())
				require.Empty(t, jar.Cookies(callback.Request.URL.ResolveReference(&url.URL{Path: "/studio/library/"})))

				confirm, result := request("POST", final)
				_, ok = s.take(confirm, proof.state, step)
				require.True(t, ok, "browser did not send the rotated cookie to %s", final)
				jar.SetCookies(confirm.Request.URL, result.Result().Cookies())
				assert.Empty(t, jar.Cookies(confirm.Request.URL))
			})
		}
	}
}

// TestSocialChallengeLifetime checks both sides of the in-memory boundary.
func TestSocialChallengeLifetime(t *testing.T) {
	b := newSocialBrowser(t)
	state, cookie := b.start(t)
	f := b.server.flows[state]
	f.expires = time.Now().Add(-time.Second)
	b.server.flows[state] = f
	w := b.request(t, "google/callback?state="+state+"&code="+testSocialCode, cookie, "", nil)
	assert.Contains(t, w.Header().Get("Location"), "step=error")
	assert.Empty(t, b.server.flows)
	assert.Zero(t, b.provider.exchanges)

	firstNonce, firstVerifier := b.provider.nonce, b.provider.verifier
	for i := range socialMaxFlows {
		b.server.flows[string(rune(i))] = socialFlow{expires: time.Now().Add(time.Minute)}
	}
	w = b.request(t, "google/login", nil, "", nil)
	assert.Equal(t, http.StatusTooManyRequests, w.Code)
	assert.Empty(t, w.Header().Get("Set-Cookie"))
	assert.Empty(t, w.Header().Get("Location"))
	assert.Len(t, b.server.flows, socialMaxFlows)
	assert.Equal(t, firstNonce, b.provider.nonce)
	assert.Equal(t, firstVerifier, b.provider.verifier)

	// Expiring a single slot permits a fresh challenge without reusing any binding.
	b.server.flows[string(rune(0))] = socialFlow{expires: time.Now().Add(-time.Second)}
	second, secondCookie := b.start(t)
	assert.NotEqual(t, state, second)
	assert.NotEqual(t, cookie.Value, secondCookie.Value)
	assert.NotEqual(t, firstNonce, b.provider.nonce)
	assert.NotEqual(t, firstVerifier, b.provider.verifier)
	assert.Len(t, b.server.flows, socialMaxFlows)
	assert.Equal(t, b.provider.nonce, b.server.flows[second].nonce)
	assert.Equal(t, b.provider.verifier, b.server.flows[second].verifier)
}

// TestSocialChallengeAtomicity simulates two tabs submitting the same challenge.
func TestSocialChallengeAtomicity(t *testing.T) {
	b := newSocialBrowser(t)
	state, cookie := b.start(t)
	var won atomic.Int32
	var group sync.WaitGroup
	for range 8 {
		group.Go(func() {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Params = gin.Params{{Key: "provider", Value: "google"}}
			c.Request = httptest.NewRequest(http.MethodGet, b.server.origin, nil)
			c.Request.AddCookie(cookie)
			if _, ok := b.server.take(c, state, "callback"); ok {
				won.Add(1)
			}
		})
	}
	group.Wait()
	assert.Equal(t, int32(1), won.Load())
}
