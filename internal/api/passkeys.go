package api

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"
	"golang.org/x/time/rate"

	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/event"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/internal/server/limiter"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/clean"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/i18n"
	"github.com/photoprism/photoprism/pkg/log/status"
)

const passkeyTTL = 3 * time.Minute

type passkeyServer struct {
	auth                       *webauthn.WebAuthn
	store                      *entity.PasskeyStore
	origin, host, base, cookie string
	secure                     bool
	starts                     *limiter.Limit
	mu                         sync.Mutex
	pending                    map[[32]byte]passkeyFlow
}

type passkeyFlow struct {
	step, uid, sessionID, name string
	credentialID, revision     string
	registrationProof          [sha256.Size]byte
	method                     authn.MethodType
	challenge                  *webauthn.SessionData
	expires                    time.Time
}

type passkeyOwner struct {
	user   *entity.User
	keys   webauthn.Credentials
	record *entity.Passkey
}

// WebAuthnID returns an opaque handle scoped to this installation, without any personal information.
func (o *passkeyOwner) WebAuthnID() []byte {
	mac := hmac.New(sha256.New, get.Config().TokenSigningKey())
	mac.Write([]byte("BrandPrism WebAuthn handle v1\x00" + o.user.UserUID))
	return mac.Sum(nil)
}

// WebAuthnName identifies the account in the authenticator's chooser.
func (o *passkeyOwner) WebAuthnName() string { return o.user.UserName }

// WebAuthnDisplayName supplies a human-readable account label.
func (o *passkeyOwner) WebAuthnDisplayName() string { return o.user.UserName }

// WebAuthnCredentials supplies only the credentials belonging to this account.
func (o *passkeyOwner) WebAuthnCredentials() []webauthn.Credential { return o.keys }

// Passkeys registers the passkey authentication and management routes.
func Passkeys(router *gin.RouterGroup) {
	s := newPasskeyServer(get.Config())
	group := router.Group("/passkeys")
	group.GET("/status", s.status)
	group.Use(s.guard)
	group.GET("/account", s.list)
	group.DELETE("/account/:id", s.remove)
	group.POST("/register/begin", s.beginRegistration)
	group.POST("/register/finish", s.finishRegistration)
	group.POST("/login/begin", s.beginLogin)
	group.POST("/login/finish", s.finishLogin)
	group.POST("/login/verify", s.verify)
}

// status exposes one availability bit so empty libraries keep a minimal sign-in screen.
//
// @Summary Check if this library supports passkey sign-in
// @Tags Authentication
// @Router /api/v1/passkeys/status [get]
func (s *passkeyServer) status(c *gin.Context) {
	c.Header(header.CacheControl, header.CacheControlNoStore)
	c.JSON(http.StatusOK, gin.H{"enabled": s.available(c) && s.store.Enrolled()})
}

// newPasskeyServer pins the browser's exact origin and domain to the configured library.
func newPasskeyServer(conf *config.Config) *passkeyServer {
	u, err := url.Parse(conf.SiteUrl())
	if err != nil || u.User != nil || u.Hostname() == "" || net.ParseIP(u.Hostname()) != nil ||
		(u.Scheme != "https" && (u.Scheme != "http" || u.Hostname() != "localhost")) {
		return nil
	}
	s := &passkeyServer{
		origin: u.Scheme + "://" + u.Host, host: u.Host, base: conf.SiteUrl(), secure: u.Scheme == "https", cookie: "bp-passkey",
		pending: make(map[[32]byte]passkeyFlow), starts: limiter.NewLimit(rate.Every(3*time.Second), 25),
	}
	if s.secure {
		s.cookie = "__Host-" + s.cookie
	}
	s.auth, err = webauthn.New(&webauthn.Config{
		RPDisplayName: "BrandPrism", RPID: u.Hostname(), RPOrigins: []string{s.origin},
		AuthenticatorSelection: protocol.AuthenticatorSelection{UserVerification: protocol.VerificationRequired},
	})
	if err != nil {
		return nil
	}
	s.store, err = entity.NewPasskeyStore(conf.TokenSigningKey())
	if err != nil {
		return nil
	}
	return s
}

// available disables ceremonies when the library's mode, domain or secure transport changes.
func (s *passkeyServer) available(c *gin.Context) bool {
	conf := get.Config()
	return s != nil && !header.IsCdn(c.Request) && conf.AuthMode() == config.AuthModePasswd && !conf.Public() && !conf.Portal() && !conf.Demo() &&
		strings.EqualFold(c.Request.Host, s.host) && conf.SiteUrl() == s.base && libraryBackupTransport(c, conf)
}

// guard checks origin and rate limits before handling any authentication payload.
func (s *passkeyServer) guard(c *gin.Context) {
	c.Header(header.CacheControl, header.CacheControlNoStore)
	c.Header("Referrer-Policy", "no-referrer")
	c.Header("X-Content-Type-Options", "nosniff")
	if !s.available(c) {
		Abort(c, http.StatusNotFound, i18n.ErrNotFound)
		return
	}
	origins := c.Request.Header.Values("Origin")
	sites := c.Request.Header.Values(header.FetchSite)
	if len(origins) > 1 || (len(origins) == 1 && origins[0] != s.origin) || len(sites) > 1 || (len(sites) == 1 && sites[0] != "same-origin") {
		AbortForbidden(c)
		return
	}
	if c.Request.Method == http.MethodGet {
		return
	}
	if (get.Config().ReadOnly() && strings.Contains(c.FullPath(), "/passkeys/register/")) || len(origins) != 1 || c.ContentType() != "application/json" {
		AbortForbidden(c)
		return
	}
	LimitRequestBodyBytes(c, MaxAuthRequestBytes)
	if c.Request.ContentLength > MaxAuthRequestBytes {
		AbortRequestTooLarge(c, i18n.ErrBadRequest)
		return
	}
	ip := ClientIP(c)
	cost := 1
	if strings.HasSuffix(c.FullPath(), "/verify") || strings.HasSuffix(c.FullPath(), "/register/begin") || c.Request.Method == http.MethodDelete {
		cost = 3
	}
	r := limiter.Login.RequestN(ip, cost)
	if r.Reject() || limiter.Auth.Reject(ip) || (strings.HasSuffix(c.FullPath(), "/begin") && s.starts.Request(ip).Reject()) {
		limiter.AbortJSON(c)
		return
	}
	c.Next()
	if c.Writer.Status() < 400 {
		r.Success()
	}
}

// setCookie binds each ceremony to a fresh host-only browser nonce.
func (s *passkeyServer) setCookie(c *gin.Context, secret string, age int) {
	http.SetCookie(c.Writer, &http.Cookie{Name: s.cookie, Path: "/", Value: secret, HttpOnly: true, Secure: s.secure, SameSite: http.SameSiteStrictMode, MaxAge: age})
}

// issue stores pending WebAuthn state only on the server and caps unfinished ceremonies.
func (s *passkeyServer) issue(c *gin.Context, flow passkeyFlow) bool {
	now := time.Now()
	flow.expires = now.Add(passkeyTTL)
	secret := rand.Text()
	s.mu.Lock()
	defer s.mu.Unlock()
	for key, old := range s.pending {
		if !now.Before(old.expires) {
			delete(s.pending, key)
		}
	}
	if len(s.pending) >= 512 {
		limiter.AbortJSON(c)
		return false
	}
	s.pending[sha256.Sum256([]byte(secret))] = flow
	s.setCookie(c, secret, int(passkeyTTL/time.Second))
	return true
}

// consume takes one challenge atomically, including on failed verification.
func (s *passkeyServer) consume(c *gin.Context, step string) (passkeyFlow, bool) {
	secret, err := c.Request.Cookie(s.cookie)
	if err != nil || secret.Value == "" {
		return passkeyFlow{}, false
	}
	key := sha256.Sum256([]byte(secret.Value))
	s.mu.Lock()
	flow, ok := s.pending[key]
	delete(s.pending, key)
	s.mu.Unlock()
	s.setCookie(c, "", -1)
	return flow, ok && flow.step == step && time.Now().Before(flow.expires)
}

// denyPasskey returns the same error for a missing key, a stale account or a bad signature.
func denyPasskey(c *gin.Context) {
	event.LoginError(ClientIP(c), "passkey", "", UserAgent(c), status.Denied)
	Abort(c, http.StatusUnauthorized, i18n.ErrInvalidCredentials)
}

// passkeyAccount permits only interactive, unscoped sessions managing their own local password.
func passkeyAccount(c *gin.Context) (*entity.Session, *entity.User) {
	sess := interactiveAccount(c, false)
	if sess == nil {
		return nil, nil
	}
	if p := sess.GetProvider(); !p.RequiresLocalPassword() && p != authn.ProviderSocial {
		AbortForbidden(c)
		return nil, nil
	}
	u := socialAccount(sess.UserUID)
	if u == nil {
		AbortForbidden(c)
		return nil, nil
	}
	return sess, u
}

type passkeyConfirmation struct {
	Password string `json:"password"`
	Passcode string `json:"passcode"`
	Name     string `json:"name"`
}

// passkeyConfirm verifies the current password and any configured second factor before a mutation.
func passkeyConfirm(c *gin.Context, u *entity.User) (*passkeyConfirmation, *entity.Password) {
	var in passkeyConfirmation
	pw := entity.FindPassword(u.UserUID)
	if c.ShouldBindJSON(&in) != nil || pw == nil || pw.Invalid(in.Password) {
		denyPasskey(c)
		return nil, nil
	}
	if u.Method().Is(authn.Method2FA) {
		if ok, _, err := u.VerifyPasscode(clean.Passcode(in.Passcode)); err != nil || !ok {
			denyPasskey(c)
			return nil, nil
		}
	}
	return &in, pw
}

// list returns labels and dates for a single account, with at most ten rows.
//
// @Summary List this account's passkeys
// @Tags Authentication
// @Router /api/v1/passkeys/account [get]
func (s *passkeyServer) list(c *gin.Context) {
	_, u := passkeyAccount(c)
	if u == nil {
		return
	}
	keys, _, err := s.store.List(u.UserUID, false)
	if err != nil {
		Abort(c, http.StatusInternalServerError, i18n.ErrUnexpected)
		return
	}
	c.JSON(http.StatusOK, gin.H{"keys": keys, "limit": entity.MaxPasskeys, "readOnly": get.Config().ReadOnly(), "mfa": u.Method().Is(authn.Method2FA)})
}

// remove revokes a passkey with fresh owner proof.
//
// @Summary Remove a passkey
// @Tags Authentication
// @Router /api/v1/passkeys/account/{id} [delete]
func (s *passkeyServer) remove(c *gin.Context) {
	_, u := passkeyAccount(c)
	if u == nil {
		return
	}
	if in, _ := passkeyConfirm(c, u); in == nil {
		return
	}
	if s.store.Delete(u.UserUID, c.Param("id")) != nil {
		Abort(c, http.StatusNotFound, i18n.ErrNotFound)
		return
	}
	event.AuditInfo([]string{"passkey", "account %s", status.Deleted}, u.RefID)
	c.JSON(http.StatusOK, gin.H{"removed": true})
}

// beginRegistration binds the account, session, MFA setting and password generation to this request.
//
// @Summary Start passkey registration
// @Tags Authentication
// @Router /api/v1/passkeys/register/begin [post]
func (s *passkeyServer) beginRegistration(c *gin.Context) {
	sess, u := passkeyAccount(c)
	if u == nil {
		return
	}
	in, pw := passkeyConfirm(c, u)
	if in == nil {
		return
	}
	name := strings.TrimSpace(in.Name)
	if name == "" || len([]rune(name)) > 64 {
		Abort(c, http.StatusBadRequest, i18n.ErrBadRequest)
		return
	}
	keys, exclude, err := s.store.List(u.UserUID, true)
	if err != nil || len(keys) >= entity.MaxPasskeys {
		Abort(c, http.StatusConflict, i18n.ErrSaveFailed)
		return
	}
	options, data, err := s.auth.BeginRegistration(&passkeyOwner{user: u, keys: exclude},
		webauthn.WithResidentKeyRequirement(protocol.ResidentKeyRequirementRequired),
		webauthn.WithExclusions(exclude.CredentialDescriptors()), webauthn.WithExtensions(webauthn.WithExtensionCredProps()))
	if err != nil {
		denyPasskey(c)
		return
	}
	flow := passkeyFlow{step: "register", uid: u.UserUID, name: name, sessionID: sess.ID, challenge: data, method: u.Method(), registrationProof: s.store.RegistrationProof(pw)}
	if s.issue(c, flow) {
		c.JSON(http.StatusOK, options)
	}
}

// finishRegistration accepts a verified discoverable credential for the same interactive account.
//
// @Summary Finish passkey registration
// @Tags Authentication
// @Router /api/v1/passkeys/register/finish [post]
func (s *passkeyServer) finishRegistration(c *gin.Context) {
	sess, u := passkeyAccount(c)
	if u == nil {
		return
	}
	f, ok := s.consume(c, "register")
	if !ok || f.sessionID != sess.ID || f.uid != u.UserUID || f.method != u.Method() {
		denyPasskey(c)
		return
	}
	credential, err := s.auth.FinishRegistration(&passkeyOwner{user: u}, *f.challenge, c.Request)
	if err != nil || (credential.Extensions.RK != nil && !*credential.Extensions.RK) {
		denyPasskey(c)
		return
	}
	key, err := s.store.Create(u.UserUID, f.name, f.registrationProof, credential)
	if err != nil {
		Abort(c, http.StatusConflict, i18n.ErrSaveFailed)
		return
	}
	event.AuditInfo([]string{"passkey", "account %s", status.Created}, u.RefID)
	c.JSON(http.StatusCreated, key)
}
