package api

import (
	"bytes"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/go-webauthn/webauthn/protocol/webauthncbor"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/rnd"
)

const passkeyOrigin = "https://workspace.example.org"

type passkeyFixture struct {
	app            http.Handler
	user           *entity.User
	token          string
	private        *ecdsa.PrivateKey
	id             []byte
	handle, origin string
	cookie         *http.Cookie
	counter        uint32
}

// newPasskeyFixture signs into an isolated account and creates a virtual ES256 authenticator.
func newPasskeyFixture(t *testing.T) *passkeyFixture {
	t.Helper()
	app, router, conf := NewApiTest()
	original, mode := conf.Options().SiteUrl, conf.AuthMode()
	conf.Options().SiteUrl = passkeyOrigin + "/"
	conf.SetAuthMode(config.AuthModePasswd)
	t.Cleanup(func() { conf.SetAuthMode(mode); conf.Options().SiteUrl = original })
	installAuthBudget(t, 150)
	user := newAccessTestUser(t, acl.RoleAdmin.String())
	t.Cleanup(func() { entity.Db().Where("user_uid = ?", user.UserUID).Delete(&entity.Passkey{}) })
	Passkeys(router)
	token := AuthenticateUser(app, router, user.UserName, accessTestPassword)
	require.NotEmpty(t, token)
	private, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	require.NoError(t, err)
	return &passkeyFixture{app: app, user: user, token: token, origin: passkeyOrigin, private: private, id: []byte(rand.Text())}
}

// send mirrors browser cookies across the real routes and rejects leaked secrets.
func (b *passkeyFixture) send(t *testing.T, method, path string, body any, status int) gjson.Result {
	t.Helper()
	payload, err := json.Marshal(body)
	require.NoError(t, err)
	req := httptest.NewRequest(method, passkeyOrigin+"/api/v1/passkeys/"+path, bytes.NewReader(payload))
	if b.token != "" {
		header.SetAuthorization(req, b.token)
	}
	if b.origin != "" {
		req.Header.Set("Origin", b.origin)
	}
	req.Header.Set("Content-Type", "application/json")
	if b.cookie != nil {
		req.AddCookie(b.cookie)
	}
	out := httptest.NewRecorder()
	b.app.ServeHTTP(out, req)
	require.Equal(t, status, out.Code, "unexpected response for %s", path)
	require.Equal(t, "no-store", out.Header().Get("Cache-Control"))
	require.NotContains(t, out.Body.String(), accessTestPassword)
	for _, c := range out.Result().Cookies() {
		if c.Name != "__Host-bp-passkey" {
			continue
		}
		require.True(t, c.HttpOnly && c.Secure)
		require.Equal(t, "/", c.Path)
		require.Empty(t, c.Domain)
		require.Equal(t, http.SameSiteStrictMode, c.SameSite)
		b.cookie = c
	}
	return gjson.ParseBytes(out.Body.Bytes())
}

// response constructs a WebAuthn registration or signed assertion for the challenge.
func (b *passkeyFixture) response(t *testing.T, options gjson.Result, register bool) map[string]any {
	t.Helper()
	enc := base64.RawURLEncoding.EncodeToString
	kind := "webauthn.get"
	if register {
		kind = "webauthn.create"
	}
	client, err := json.Marshal(map[string]string{"type": kind, "origin": b.origin, "challenge": options.Get("publicKey.challenge").String()})
	require.NoError(t, err)
	data := map[string]string{"clientDataJSON": enc(client)}
	rp := sha256.Sum256([]byte("workspace.example.org"))
	authData := append(rp[:], byte(5)) // User presence and verification
	b.counter++
	authData = binary.BigEndian.AppendUint32(authData, b.counter)
	if register {
		b.handle = options.Get("publicKey.user.id").String()
		authData[32] |= 0x40 // Attested credential data
		authData = append(authData, make([]byte, 16)...)
		authData = binary.BigEndian.AppendUint16(authData, uint16(len(b.id)))
		authData = append(authData, b.id...)
		public, err := b.private.PublicKey.Bytes()
		require.NoError(t, err)
		cose, err := webauthncbor.Marshal(map[int]any{1: 2, 3: -7, -1: 1, -2: public[1:33], -3: public[33:]})
		require.NoError(t, err)
		attestation, err := webauthncbor.Marshal(map[string]any{"fmt": "none", "attStmt": map[string]any{}, "authData": append(authData, cose...)})
		require.NoError(t, err)
		data["attestationObject"] = enc(attestation)
	} else {
		clientHash := sha256.Sum256(client)
		digest := sha256.Sum256(append(authData, clientHash[:]...))
		signature, err := ecdsa.SignASN1(rand.Reader, b.private, digest[:])
		require.NoError(t, err)
		data["signature"] = enc(signature)
		data["userHandle"] = b.handle
		data["authenticatorData"] = enc(authData)
	}
	return map[string]any{"id": enc(b.id), "rawId": enc(b.id), "type": "public-key", "response": data, "clientExtensionResults": map[string]any{}}
}

// enroll follows the discoverable registration flow and returns the opaque management identifier.
func (b *passkeyFixture) enroll(t *testing.T) string {
	t.Helper()
	opts := b.send(t, "POST", "register/begin", map[string]string{"password": accessTestPassword, "name": "Personal"}, 200)
	require.Equal(t, "required", opts.Get("publicKey.authenticatorSelection.userVerification").String())
	require.Equal(t, "required", opts.Get("publicKey.authenticatorSelection.residentKey").String())
	require.Equal(t, "workspace.example.org", opts.Get("publicKey.rp.id").String())
	proof := b.response(t, opts, true)
	result := b.send(t, "POST", "register/finish", proof, 201)
	require.Equal(t, "Personal", result.Get("name").String())
	require.False(t, result.Get("Credential").Exists())
	require.Equal(t, rnd.Sha256(b.id), result.Get("id").String())
	return result.Get("id").String()
}

// assertion begins an anonymous, user-verified challenge and signs the assertion.
func (b *passkeyFixture) assertion(t *testing.T) map[string]any {
	t.Helper()
	opts := b.send(t, "POST", "login/begin", struct{}{}, 200)
	require.Equal(t, "required", opts.Get("publicKey.userVerification").String())
	require.False(t, opts.Get("publicKey.allowCredentials.0").Exists())
	return b.response(t, opts, false)
}

// TestPasskeyRoundTrip exercises actual attestation, assertion verification, session and removal.
func TestPasskeyRoundTrip(t *testing.T) {
	b := newPasskeyFixture(t)
	proof := map[string]string{"password": accessTestPassword}
	b.send(t, "POST", "register/begin", map[string]string{"password": "invalid", "name": "Wrong"}, 401)
	id := b.enroll(t)
	require.True(t, b.send(t, "GET", "status", nil, 200).Get("enabled").Bool())
	require.Equal(t, id, b.send(t, "GET", "account", nil, 200).Get("keys.0.id").String())
	b.token = ""
	b.send(t, "GET", "account", nil, 401)
	body := b.assertion(t)
	original := b.cookie
	result := b.send(t, "POST", "login/finish", body, 200)
	b.token = result.Get("access_token").String()
	require.NotEmpty(t, b.token)
	sess, err := entity.FindSession(rnd.SessionID(b.token))
	require.NoError(t, err)
	require.Equal(t, b.user.UserUID, sess.UserUID)
	require.Equal(t, authn.ProviderSocial, sess.GetProvider())
	b.cookie = original
	b.send(t, "POST", "login/finish", body, 401)
	require.True(t, b.send(t, "GET", "account", nil, 200).Get("keys.0.lastUsedAt").Time().After(time.Time{}))
	b.send(t, "DELETE", "account/"+id, map[string]string{"password": "invalid"}, 401)
	b.send(t, "DELETE", "account/"+id, proof, 200)
	b.send(t, "POST", "login/finish", b.assertion(t), 401)
}

// TestPasskeyBoundaries verifies origin, browser challenge, account, signature and reset checks.
func TestPasskeyBoundaries(t *testing.T) {
	b := newPasskeyFixture(t)
	b.enroll(t)
	b.token = ""
	b.origin = "https://other.example.org"
	b.send(t, "POST", "login/begin", struct{}{}, 403)
	b.origin = ""
	b.send(t, "POST", "login/begin", struct{}{}, 403)
	b.origin = passkeyOrigin
	assertion := b.assertion(t)
	b.cookie = nil
	b.send(t, "POST", "login/finish", assertion, 401)
	assertion = b.assertion(t)
	assertion["response"].(map[string]string)["signature"] = "AAAA"
	b.send(t, "POST", "login/finish", assertion, 401)
	assertion = b.assertion(t)
	assertion["response"].(map[string]string)["userHandle"] = "AAAA"
	b.send(t, "POST", "login/finish", assertion, 401)
	assertion = b.assertion(t)
	require.NoError(t, b.user.SetPassword("ResetPassword123!"))
	b.send(t, "POST", "login/finish", assertion, 401)
}

// TestPasskeyMFA requires the existing second factor for every login.
func TestPasskeyMFA(t *testing.T) {
	b := newPasskeyFixture(t)
	b.enroll(t)
	b.token = ""
	otp := activateLoginTOTP(t, b.user)
	challenge := b.send(t, "POST", "login/finish", b.assertion(t), 202)
	require.True(t, challenge.Get("passcode").Bool())
	require.False(t, challenge.Get("access_token").Exists())
	b.send(t, "POST", "login/verify", map[string]string{"passcode": "incorrect"}, 401)
	b.send(t, "POST", "login/finish", b.assertion(t), 202)
	code, err := otp.GenerateCode()
	require.NoError(t, err)
	result := b.send(t, "POST", "login/verify", map[string]string{"passcode": code}, 200)
	sess, err := entity.FindSession(rnd.SessionID(result.Get("access_token").String()))
	require.NoError(t, err)
	require.True(t, sess.Is2FA())
	b.send(t, "POST", "login/verify", map[string]string{"passcode": code}, 401)
}

// TestPasskeyPolicy verifies private transport, read-only registration and password fallback.
func TestPasskeyPolicy(t *testing.T) {
	b := newPasskeyFixture(t)
	_, _, conf := NewApiTest()
	old := conf.Options().ReadOnly
	t.Cleanup(func() { conf.Options().ReadOnly = old })
	id := b.enroll(t)
	conf.Options().ReadOnly = true
	require.True(t, b.send(t, "GET", "account", nil, 200).Get("readOnly").Bool())
	b.send(t, "POST", "register/begin", map[string]string{"password": accessTestPassword, "name": "Rejected"}, 403)
	b.send(t, "POST", "login/finish", b.assertion(t), 200)
	b.send(t, "DELETE", "account/"+id, map[string]string{"password": accessTestPassword}, 200)
	conf.SetAuthMode(config.AuthModePublic)
	require.False(t, b.send(t, "GET", "status", nil, 200).Get("enabled").Bool())
	b.send(t, "POST", "login/begin", struct{}{}, 404)
	conf.SetAuthMode(config.AuthModePasswd)
	conf.Options().SiteUrl = "http://workspace.example.org/"
	require.Nil(t, newPasskeyServer(conf))
	conf.Options().SiteUrl = "http://127.0.0.1:2342/"
	require.Nil(t, newPasskeyServer(conf))
	conf.Options().SiteUrl = "http://localhost:2342/"
	require.NotNil(t, newPasskeyServer(conf))
}

// TestPasskeyFlowExpiry rejects expired challenges and bounds memory across abandoned ceremonies.
func TestPasskeyFlowExpiry(t *testing.T) {
	newPasskeyFixture(t)
	_, _, conf := NewApiTest()
	s := newPasskeyServer(conf)
	require.NotNil(t, s)
	req := httptest.NewRequest(http.MethodPost, passkeyOrigin+"/api/v1/passkeys/login/finish", nil)
	cookie := &http.Cookie{Name: s.cookie, Value: rand.Text()}
	req.AddCookie(cookie)
	out := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(out)
	ctx.Request = req
	key := sha256.Sum256([]byte(cookie.Value))
	s.pending[key] = passkeyFlow{step: "login", expires: time.Now().Add(-time.Second)}
	_, ok := s.consume(ctx, "login")
	require.False(t, ok)
	require.Empty(t, s.pending)
	for range 512 {
		s.pending[sha256.Sum256([]byte(rand.Text()))] = passkeyFlow{step: "login", expires: time.Now().Add(time.Minute)}
	}
	require.False(t, s.issue(ctx, passkeyFlow{step: "login"}))
	require.Len(t, s.pending, 512)
	require.Equal(t, 429, out.Code)
}
