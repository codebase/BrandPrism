package social

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
)

const (
	tenant        = "98a3db62-24bd-4769-95c7-bbcdf573d143"
	microsoftBase = "https://login.microsoftonline.com/" + tenant
	redirect      = "https://example.org/library/auth/callback"
	googleIssuer  = "https://accounts.google.com"
)

// testConfig builds a configuration with no live credentials.
func testConfig(provider string) Config {
	cfg := Config{ID: provider, ClientID: "client", ClientSecret: "test-secret", RedirectURL: redirect}
	if provider == "microsoft" {
		cfg.Tenant = strings.ToUpper(tenant)
	}
	return cfg
}

func TestNew(t *testing.T) {
	t.Run("UnknownProvider", func(t *testing.T) {
		_, err := New(testConfig("other"))
		require.Error(t, err)
	})
	t.Run("MissingCredentials", func(t *testing.T) {
		cfg := testConfig("google")
		cfg.ClientID = " "
		_, err := New(cfg)
		require.Error(t, err)
		cfg = testConfig("github")
		cfg.ClientSecret = ""
		_, err = New(cfg)
		require.Error(t, err)
	})
	t.Run("InvalidTenant", func(t *testing.T) {
		for _, id := range []string{"", "common", "organizations", "consumers", "00000000-0000-0000-0000-000000000000", tenant + "/../common"} {
			cfg := testConfig("microsoft")
			cfg.Tenant = id
			_, err := New(cfg)
			assert.Error(t, err)
		}
	})
	t.Run("RedirectURL", func(t *testing.T) {
		cfg := testConfig("google")
		for _, raw := range []string{"", "/login", "ftp://example.org", "http://example.org", "https://user@example.org", redirect + "#test", redirect + "?test", "http://localhost.example.org/login"} {
			cfg.RedirectURL = raw
			_, err := New(cfg)
			assert.Error(t, err, raw)
		}
		for _, raw := range []string{redirect, "http://127.0.0.1:2345/login", "http://localhost:2345/login", "http://[::1]:2345/login"} {
			cfg.RedirectURL = raw
			_, err := New(cfg)
			assert.NoError(t, err, raw)
		}
	})
}

func TestClient_AuthURL(t *testing.T) {
	verifier := oauth2.GenerateVerifier()
	hash := sha256.Sum256([]byte(verifier))
	for _, tc := range []struct {
		name, id, endpoint, scope, nonce string
	}{
		{"Google", "google", googleIssuer + "/o/oauth2/v2/auth", "openid profile", "nonce"},
		{"Microsoft", "microsoft", microsoftBase + "/oauth2/v2.0/authorize", "openid", "nonce"},
		{"GitHub", "github", "https://github.com/login/oauth/authorize", "", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, err := New(testConfig(tc.id))
			require.NoError(t, err)
			state := oauth2.GenerateVerifier()
			raw := c.AuthURL(state, "nonce", verifier)
			u, err := url.Parse(raw)
			require.NoError(t, err)
			assert.Equal(t, tc.endpoint, u.Scheme+"://"+u.Host+u.Path)
			q := u.Query()
			assert.Equal(t, "code", q.Get("response_type"))
			assert.Equal(t, "client", q.Get("client_id"))
			assert.Equal(t, redirect, q.Get("redirect_uri"))
			assert.Equal(t, tc.scope, q.Get("scope"))
			assert.Equal(t, state, q.Get("state"))
			assert.Equal(t, tc.nonce, q.Get("nonce"))
			assert.Equal(t, "S256", q.Get("code_challenge_method"))
			assert.Equal(t, base64.RawURLEncoding.EncodeToString(hash[:]), q.Get("code_challenge"))
			assert.NotContains(t, raw, "test-secret")
			assert.NotContains(t, raw, verifier)
		})
	}
	t.Run("MissingBindings", func(t *testing.T) {
		c, err := New(testConfig("google"))
		require.NoError(t, err)
		state := oauth2.GenerateVerifier()
		for _, invalid := range []string{"", state[:10], "!" + state[1:], verifier} {
			assert.Empty(t, c.AuthURL(invalid, "nonce", verifier))
		}
		assert.Empty(t, c.AuthURL(state, state, verifier))
		assert.Empty(t, c.AuthURL(state, "", verifier))
		assert.Empty(t, c.AuthURL(state, "nonce", "short"))
	})
}

type testTransport func(*http.Request) *http.Response

// RoundTrip handles every provider request locally, including signing key refresh.
func (f testTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r), nil
}

// reply creates an in-memory provider response.
func reply(status int, body string) *http.Response {
	return &http.Response{
		StatusCode: status, Header: http.Header{"Content-Type": {"application/json"}},
		Body: io.NopCloser(strings.NewReader(body)),
	}
}

// checkExchange ensures credentials and the original PKCE verifier go into a POST body.
func checkExchange(t *testing.T, r *http.Request, verifier string) {
	t.Helper()
	assert.Equal(t, http.MethodPost, r.Method)
	assert.Empty(t, r.URL.RawQuery)
	assert.NoError(t, r.ParseForm())
	assert.Equal(t, "code", r.PostForm.Get("code"))
	assert.Equal(t, "authorization_code", r.PostForm.Get("grant_type"))
	assert.Equal(t, "client", r.PostForm.Get("client_id"))
	assert.Equal(t, "test-secret", r.PostForm.Get("client_secret"))
	assert.Equal(t, redirect, r.PostForm.Get("redirect_uri"))
	assert.Equal(t, verifier, r.PostForm.Get("code_verifier"))
}

func TestClient_GitHubExchange(t *testing.T) {
	verifier := oauth2.GenerateVerifier()
	for _, tc := range []struct {
		name          string
		status        int
		body, subject string
	}{
		{"Account", 200, `{"login":"mutable","email":"profile@example.org","id":9007199254740993}`, "9007199254740993"},
		{"NoID", 200, `{"login":"name"}`, ""},
		{"String", 200, `{"id":"1"}`, ""},
		{"Negative", 200, `{"id":-1}`, ""},
		{"Unauthorized", 401, `{"id":1,"error":"private"}`, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, err := New(testConfig("github"))
			require.NoError(t, err)
			c.http.Transport = testTransport(func(r *http.Request) *http.Response {
				switch r.URL.String() {
				case "https://github.com/login/oauth/access_token":
					checkExchange(t, r, verifier)
					res := reply(200, "access_token=test-access&scope=&token_type=bearer")
					res.Header.Set("Content-Type", "application/x-www-form-urlencoded")
					return res
				case "https://api.github.com/user":
					assert.Equal(t, http.MethodGet, r.Method)
					assert.Equal(t, "Bearer test-access", r.Header.Get("Authorization"))
					assert.NotEmpty(t, r.Header.Get("User-Agent"))
					return reply(tc.status, tc.body)
				default:
					t.Error("unexpected provider request")
					return reply(400, "")
				}
			})
			got, err := c.Exchange(t.Context(), "code", "", verifier)
			if tc.subject == "" {
				assert.ErrorIs(t, err, errIdentity)
				assert.Empty(t, got)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, Identity{Provider: "github", Issuer: "https://github.com", Subject: tc.subject}, got)
		})
	}
}

func TestClient_OIDCExchange(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	require.NoError(t, err)
	untrusted, err := rsa.GenerateKey(rand.Reader, 2048)
	require.NoError(t, err)
	keys := fmt.Sprintf(`{"keys":[{"kid":"test","kty":"RSA","use":"sig","e":"AQAB","n":%q}]}`, base64.RawURLEncoding.EncodeToString(key.N.Bytes()))
	now := time.Now().Unix()
	verifier := oauth2.GenerateVerifier()
	for _, tc := range []struct {
		name, provider string
		change         jwt.MapClaims
		valid          bool
	}{
		{"Google", "google", nil, true},
		{"LegacyGoogleIssuer", "google", jwt.MapClaims{"iss": "accounts.google.com"}, true},
		{"Microsoft", "microsoft", jwt.MapClaims{"tid": tenant, "azp": nil}, true},
		{"MissingTenant", "microsoft", nil, false},
		{"WrongTenant", "microsoft", jwt.MapClaims{"tid": "other"}, false},
		{"WrongTenantIssuer", "microsoft", jwt.MapClaims{"tid": tenant, "iss": googleIssuer}, false},
		{"WrongIssuer", "google", jwt.MapClaims{"iss": "https://example.org"}, false},
		{"WrongAudience", "google", jwt.MapClaims{"aud": "other"}, false},
		{"ExtraAudience", "google", jwt.MapClaims{"aud": []string{"client", "other"}}, false},
		{"WrongAuthorizedParty", "google", jwt.MapClaims{"azp": "other"}, false},
		{"WrongNonce", "google", jwt.MapClaims{"nonce": "other"}, false},
		{"MissingNonce", "google", jwt.MapClaims{"nonce": nil}, false},
		{"MissingSubject", "google", jwt.MapClaims{"sub": nil}, false},
		{"InvalidSubject", "google", jwt.MapClaims{"sub": " "}, false},
		{"Expired", "google", jwt.MapClaims{"exp": now - 60}, false},
		{"NotYetValid", "google", jwt.MapClaims{"nbf": now + 600}, false},
		{"IssuedInFuture", "google", jwt.MapClaims{"iat": now + 600}, false},
		{"AccessTokenMismatch", "google", jwt.MapClaims{"at_hash": "wrong"}, false},
		{"WrongKey", "google", nil, false},
		{"WrongAlgorithm", "google", nil, false},
		{"NullPayload", "google", nil, false},
		{"MissingToken", "google", nil, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, err := New(testConfig(tc.provider))
			require.NoError(t, err)
			issuer, endpoint, jwks := googleIssuer, "https://oauth2.googleapis.com/token", "https://www.googleapis.com/oauth2/v3/certs"
			if tc.provider == "microsoft" {
				issuer, endpoint, jwks = microsoftBase+"/v2.0", microsoftBase+"/oauth2/v2.0/token", microsoftBase+"/discovery/v2.0/keys"
			}
			claims := jwt.MapClaims{"sub": "stable-ID", "iss": issuer, "aud": "client", "azp": "client", "iat": now - 10, "exp": now + 3600, "nonce": "nonce", "email": "mutable@example.org"}
			for k, v := range tc.change {
				claims[k] = v
			}
			signingKey, method := key, jwt.SigningMethodRS256
			switch tc.name {
			case "WrongKey":
				signingKey = untrusted
			case "WrongAlgorithm":
				method = jwt.SigningMethodRS512
			case "NullPayload":
				claims = nil
			}
			token := jwt.NewWithClaims(method, claims)
			token.Header["kid"] = "test"
			raw, err := token.SignedString(signingKey)
			require.NoError(t, err)
			if tc.name == "MissingToken" {
				raw = ""
			}
			c.http.Transport = testTransport(func(r *http.Request) *http.Response {
				switch r.URL.String() {
				case endpoint:
					checkExchange(t, r, verifier)
					return reply(200, fmt.Sprintf(`{"access_token":"test-access","token_type":"Bearer","id_token":%q}`, raw))
				case jwks:
					assert.Equal(t, http.MethodGet, r.Method)
					assert.Empty(t, r.Header.Get("Authorization"))
					return reply(200, keys)
				default:
					t.Error("unexpected provider request")
					return reply(400, "")
				}
			})
			got, err := c.Exchange(t.Context(), "code", "nonce", verifier)
			if !tc.valid {
				assert.ErrorIs(t, err, errIdentity)
				assert.Empty(t, got)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, Identity{Provider: tc.provider, Issuer: issuer, Subject: "stable-ID"}, got)
		})
	}
}

func TestClient_ExchangeFailure(t *testing.T) {
	verifier := oauth2.GenerateVerifier()
	t.Run("MissingBindings", func(t *testing.T) {
		c, err := New(testConfig("google"))
		require.NoError(t, err)
		c.http.Transport = testTransport(func(*http.Request) *http.Response {
			t.Error("unexpected token request")
			return reply(400, "")
		})
		_, err = c.Exchange(t.Context(), "", "nonce", verifier)
		assert.ErrorIs(t, err, errExchange)
		_, err = c.Exchange(t.Context(), "code", "", verifier)
		assert.ErrorIs(t, err, errExchange)
		_, err = c.Exchange(t.Context(), "code", "nonce", "short")
		assert.ErrorIs(t, err, errExchange)
	})
	t.Run("NoRedirectOrLeak", func(t *testing.T) {
		c, err := New(testConfig("google"))
		require.NoError(t, err)
		assert.Positive(t, c.http.Timeout)
		c.http.Transport = testTransport(func(r *http.Request) *http.Response {
			assert.Equal(t, "https://oauth2.googleapis.com/token", r.URL.String())
			res := reply(307, `{"error":"test-secret"}`)
			res.Header.Set("Location", "https://example.org/unexpected")
			return res
		})
		got, err := c.Exchange(t.Context(), "code", "nonce", verifier)
		require.ErrorIs(t, err, errExchange)
		assert.NotContains(t, err.Error(), "test-secret")
		assert.Empty(t, got)
	})
}
