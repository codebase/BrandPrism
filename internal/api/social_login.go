package api

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/url"
	"strings"

	"github.com/gin-gonic/gin"
	"golang.org/x/oauth2"

	"github.com/photoprism/photoprism/internal/auth/social"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/event"
	"github.com/photoprism/photoprism/internal/form"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/internal/server/limiter"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/i18n"
	"github.com/photoprism/photoprism/pkg/log/status"
)

// SocialLogin registers optional sign-in methods for existing local accounts.
// Provider credentials never reach the unauthenticated routes.
func SocialLogin(router *gin.RouterGroup) {
	newSocialServer(get.Config()).register(router)
}

func (s *socialServer) register(router *gin.RouterGroup) {
	g := router.Group("/auth", func(c *gin.Context) {
		c.Header(header.CacheControl, header.CacheControlNoStore)
		c.Header("Referrer-Policy", "no-referrer")
		c.Header("X-Content-Type-Options", "nosniff")
		if header.IsCdn(c.Request) {
			AbortNotFound(c)
		}
	})
	s.registerAdmin(router)
	s.registerAccount(g)
	g.GET("/providers", s.providers)
	g.GET("/:provider/login", s.start)
	g.GET("/:provider/callback", s.callback)
	g.POST("/:provider/complete", s.complete)
}

func (s *socialServer) available(c *gin.Context) bool {
	conf := get.Config()
	return !conf.Public() && !conf.Demo() && !conf.Portal() &&
		strings.EqualFold(c.Request.Host, s.host) && s.origin+s.base == strings.TrimSuffix(conf.SiteUrl(), "/")+"/api/v1/auth/"
}

// providers lists the enabled providers for this workspace in display order.
//
// @Summary List available sign-in providers
// @Tags Authentication
// @Produce json
// @Success 200 {object} gin.H
// @Router /api/v1/auth/providers [get]
func (s *socialServer) providers(c *gin.Context) {
	s.cfgMu.RLock()
	defer s.cfgMu.RUnlock()
	ids := make([]string, 0, len(s.clients))
	if s.available(c) {
		for _, id := range socialIDs {
			if s.clients[id] != nil {
				ids = append(ids, id)
			}
		}
	}
	c.JSON(http.StatusOK, gin.H{"providers": ids})
}

// check applies the login budget. Only callbacks may use an unpublished provider for a test.
func (s *socialServer) check(c *gin.Context, cost int, callback bool) *limiter.Request {
	id := c.Param("provider")
	if !s.available(c) || (s.clients[id] == nil && !(callback && !s.managed[id] && s.local[id].client != nil)) {
		AbortNotFound(c)
		return nil
	}
	if c.Request.Method == http.MethodGet && header.NotDocumentNavigation(c.Request) {
		AbortForbidden(c)
		return nil
	}
	ip := ClientIP(c)
	r := limiter.Login.RequestN(ip, cost)
	if r.Reject() || limiter.Auth.Reject(ip) {
		event.RateLimitExceeded(ip, "social login")
		limiter.AbortJSON(c)
		return nil
	}
	return r
}

// start initiates a browser-bound authorization code exchange.
//
// @Summary Start provider sign-in
// @Tags Authentication
// @Param provider path string true "Sign-in provider" Enums(google,microsoft,github)
// @Success 303 {string} string "Redirect to provider"
// @Router /api/v1/auth/{provider}/login [get]
func (s *socialServer) start(c *gin.Context) {
	if header.CrossSiteNotAllowed(c.Request, "") {
		AbortForbidden(c)
		return
	}
	s.cfgMu.RLock()
	defer s.cfgMu.RUnlock()
	r := s.check(c, 1, false)
	if r == nil {
		return
	}
	// A successful redirect returns the login budget. Bound new challenges
	// separately so abandoned attempts cannot fill the cache from one network.
	if s.starts.Reject(ClientIP(c)) {
		r.Success()
		limiter.AbortJSON(c)
		return
	}
	id := c.Param("provider")
	f := socialFlow{provider: id, step: "callback", nonce: oauth2.GenerateVerifier(), verifier: oauth2.GenerateVerifier()}
	state := s.issue(c, f)
	if state == "" {
		limiter.AbortJSON(c)
		return
	}
	r.Success()
	c.Redirect(http.StatusSeeOther, s.clients[id].AuthURL(state, f.nonce, f.verifier))
}

// Use only stable, provider-verified identifiers, never a login name, profile or email.
// Include the issuer so a new tenant cannot inherit the old tenant's mappings.
func socialDigest(identity social.Identity) string {
	h := sha256.Sum256([]byte(identity.Provider + "\x00" + identity.Issuer + "\x00" + identity.Subject))
	return hex.EncodeToString(h[:])
}

func socialAccount(uid string) *entity.User {
	u := entity.FindUserByUID(uid)
	if u == nil || u.UserUID != uid || !socialEligible(u) {
		return nil
	}
	return u
}

func socialEligible(u *entity.User) bool {
	return u != nil && u.CanLogIn() && u.Provider().RequiresLocalPassword()
}

// callback validates state before exchanging the code. Even an already-linked
// identity must complete a second, same-origin step to receive a session.
//
// @Summary Verify the provider response
// @Tags Authentication
// @Param provider path string true "Sign-in provider" Enums(google,microsoft,github)
// @Success 303 {string} string "Continue on the local sign-in screen"
// @Router /api/v1/auth/{provider}/callback [get]
func (s *socialServer) callback(c *gin.Context) {
	id := c.Param("provider")
	q, err := url.ParseQuery(c.Request.URL.RawQuery)
	s.cfgMu.RLock()
	r := s.check(c, 1, true)
	if r == nil {
		s.cfgMu.RUnlock()
		return
	}
	var f socialFlow
	var valid bool
	if err == nil && len(q["state"]) == 1 {
		f, valid = s.take(c, q.Get("state"), "callback")
	}
	client, revision := s.clients[id], s.revision[id]
	if f.testSession != "" {
		client = s.local[id].client
	}
	s.cfgMu.RUnlock()

	fail := func() {
		if f.testSession != "" {
			s.returnTest(c, id, false)
			return
		}
		if f.accountUID != "" {
			c.Redirect(http.StatusSeeOther, get.Config().FrontendUri("/settings/account")+"?connect=error")
			return
		}
		event.LoginError(ClientIP(c), id, "", UserAgent(c), status.Denied)
		c.Redirect(http.StatusSeeOther, s.login+"?social="+id+"&step=error")
	}
	if !valid || client == nil || q.Has("error") || len(q["code"]) != 1 || q.Get("code") == "" || len(q.Get("code")) > 8192 {
		fail()
		return
	}
	ident, err := client.Exchange(c.Request.Context(), q.Get("code"), f.nonce, f.verifier)
	if err != nil || ident.Provider != id || ident.Issuer == "" || ident.Subject == "" {
		fail()
		return
	}

	// A test may mark this exact configuration as verified. Never create an account,
	// link a user, or issue a session from an administrator's connection test.
	if f.testSession != "" {
		ok := s.finishTest(c, f, revision)
		if ok {
			r.Success()
		}
		s.returnTest(c, id, ok)
		return
	}
	s.cfgMu.RLock()
	defer s.cfgMu.RUnlock()
	if s.revision[id] != revision || !s.available(c) {
		fail()
		return
	}
	if f.accountUID != "" {
		r.Success()
		s.accountCallback(c, f, socialDigest(ident))
		return
	}
	next := socialFlow{provider: id, digest: socialDigest(ident), step: "connect"}
	if next.uid, err = entity.FindSocialLink(id, next.digest); err != nil {
		fail()
		return
	} else if next.uid != "" {
		u := socialAccount(next.uid)
		if u == nil {
			fail()
			return
		}
		next.step = "finish"
		if u.Method().Is(authn.Method2FA) {
			next.step = "passcode"
		}
	}
	flow := s.issue(c, next)
	if flow == "" {
		limiter.AbortJSON(c)
		return
	}
	r.Success()
	c.Redirect(http.StatusSeeOther, s.login+"?social="+id+"&step="+next.step+"&flow="+flow)
}

type socialCompletion struct {
	Flow     string `json:"flow"`
	Step     string `json:"step"`
	Username string `json:"username"`
	Password string `json:"password"`
	Passcode string `json:"passcode"`
}

// identify verifies local proof before creating a new link. An existing link is
// resolved again at completion to honor password resets, revocation and MFA changes.
func (f socialFlow) identify(in socialCompletion) *entity.User {
	login := form.Login{Username: in.Username, Password: in.Password, Code: in.Passcode}
	var u *entity.User
	var pw *entity.Password
	switch f.step {
	case "connect":
		if !login.HasCredentials() || f.uid != "" {
			return nil
		}
		u = entity.FindUserByExactName(login.CleanUsername())
		if !socialEligible(u) {
			return nil
		}
		pw = entity.FindPassword(u.UserUID)
		if pw == nil || pw.Invalid(login.Password) {
			return nil
		}
	case "passcode", "finish":
		uid, err := entity.FindSocialLink(f.provider, f.digest)
		if err != nil || uid == "" || uid != f.uid {
			return nil
		}
		u = socialAccount(uid)
		if u == nil || (f.step == "passcode") != u.Method().Is(authn.Method2FA) {
			return nil
		}
	default:
		return nil
	}
	if u.Method().Is(authn.Method2FA) {
		if ok, _, err := u.VerifyPasscode(login.Passcode()); err != nil || !ok {
			return nil
		}
	}
	if pw != nil {
		if err := entity.CreateSocialLink(f.provider, f.digest, u.UserUID, pw); err != nil {
			return nil
		}
		event.AuditInfo([]string{"social login", f.provider, "linked account %s", status.Created}, u.RefID)
	}
	return u
}

// complete uses the normal BrandPrism session store and lifetime. The upstream
// authorization code and tokens are never returned to the browser application.
//
// @Summary Complete an existing account sign-in or confirm an explicit link
// @Tags Authentication
// @Accept json
// @Produce json
// @Param provider path string true "Sign-in provider" Enums(google,microsoft,github)
// @Param credentials body socialCompletion true "Single-use sign-in challenge"
// @Success 200 {object} gin.H
// @Failure 401,403,404,413,429 {object} i18n.Response
// @Router /api/v1/auth/{provider}/complete [post]
func (s *socialServer) complete(c *gin.Context) {
	if c.ContentType() != "application/json" || c.GetHeader("Origin") != s.origin || header.CrossSiteNotAllowed(c.Request, "") {
		AbortForbidden(c)
		return
	}
	var in socialCompletion
	LimitRequestBodyBytes(c, MaxSessionRequestBytes)
	if err := c.ShouldBindJSON(&in); err != nil {
		if IsRequestBodyTooLarge(err) {
			AbortRequestTooLarge(c, i18n.ErrBadRequest)
		} else {
			Abort(c, http.StatusBadRequest, i18n.ErrBadRequest)
		}
		return
	}
	cost := 1
	if in.Passcode != "" {
		cost = 3
	}
	s.cfgMu.RLock()
	defer s.cfgMu.RUnlock()
	r := s.check(c, cost, false)
	if r == nil {
		return
	}
	id, ip := c.Param("provider"), ClientIP(c)
	fail := func() {
		event.LoginError(ip, id, "", UserAgent(c), status.Denied)
		Abort(c, http.StatusUnauthorized, i18n.ErrInvalidCredentials)
	}
	if in.Step != "connect" && in.Step != "passcode" && in.Step != "finish" {
		fail()
		return
	}
	f, ok := s.take(c, in.Flow, in.Step)
	if !ok {
		fail()
		return
	}
	u := f.identify(in)
	if u == nil {
		fail()
		return
	}

	sess := get.Session().New(c)
	sess.SetProvider(authn.ProviderSocial)
	sess.SetMethod(u.Method())
	sess.SetUser(u)
	sess.SetGrantType(authn.GrantAuthorizationCode)
	saved, err := get.Session().Save(sess)
	if err != nil || saved == nil {
		entity.PreviewToken.Unset(sess.ID)
		fail()
		return
	}
	// A concurrent reset can revoke credentials and finish sweeping sessions
	// while this request is saving. Never return a session for a stale link.
	uid, err := entity.FindSocialLink(id, f.digest)
	current := socialAccount(u.UserUID)
	if err != nil || uid != saved.UserUID || current == nil || current.Method() != u.Method() || current.AclRole() != u.AclRole() {
		if deleteErr := saved.Delete(); deleteErr != nil {
			entity.PreviewToken.Unset(saved.ID)
			event.AuditErr([]string{"social login", "session cleanup", status.Failed})
		}
		fail()
		return
	}
	r.Success()
	u.UpdateLoginTime()
	event.SessionInfo(event.SessionEvent{ClientIP: ip, RefID: saved.RefID, UserName: u.UserName, Action: event.SessionLogin, Provider: id, Outcome: status.Created})
	event.LoginInfo(ip, id, u.UserName, UserAgent(c))
	SetSessionCookie(c, saved)
	c.JSON(http.StatusOK, CreateSessionResponse(saved.AuthToken(), saved, get.Config().ClientSession(saved)))
}
