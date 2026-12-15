package api

import (
	"net/http"
	"net/url"

	"github.com/gin-gonic/gin"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/event"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/internal/server/limiter"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/log/status"
	"golang.org/x/oauth2"
)

// registerAccount separates signed-in identity management from login and app grants.
func (s *socialServer) registerAccount(g *gin.RouterGroup) {
	g.GET("/account", s.accountLinks)
	g.POST("/account/:provider/start", s.beginAccountLink)
	g.POST("/account/:provider/confirm", s.changeAccountLink)
	g.DELETE("/account/:provider", s.changeAccountLink)
}

// accountSession accepts only a live interactive session with an active local password.
func (s *socialServer) accountSession(c *gin.Context) *entity.Session {
	sess := interactiveAccount(c, false)
	if sess == nil {
		return nil
	}
	if !s.available(c) || socialAccount(sess.UserUID) == nil {
		AbortForbidden(c)
		return nil
	}
	return sess
}

// accountLinks returns just the current user's connected providers, even when disabled.
// @Summary List personal sign-in methods
// @Tags Authentication
// @Router /api/v1/auth/account [get]
func (s *socialServer) accountLinks(c *gin.Context) {
	sess := s.accountSession(c)
	if sess == nil {
		return
	}
	var linked []string
	if err := entity.Db().Model(&entity.SocialLink{}).Where("user_uid = ?", sess.UserUID).Pluck("provider", &linked).Error; err != nil {
		AbortUnexpectedError(c)
		return
	}
	methods := []gin.H{}
	s.cfgMu.RLock()
	defer s.cfgMu.RUnlock()
	for _, id := range socialIDs {
		active := s.clients[id] != nil
		connected := false
		for _, v := range linked {
			if id == v {
				connected = true
			}
		}
		if active || connected {
			methods = append(methods, gin.H{"id": id, "enabled": active, "linked": connected})
		}
	}
	c.JSON(http.StatusOK, gin.H{"methods": methods, "mfa": sess.GetUser().Method().Is(authn.Method2FA)})
}

// beginAccountLink binds the browser, account and initiating session to the exchange.
// @Summary Connect a sign-in method
// @Tags Authentication
// @Router /api/v1/auth/account/{provider}/start [post]
func (s *socialServer) beginAccountLink(c *gin.Context) {
	sess := s.accountSession(c)
	if sess == nil {
		return
	}
	id := c.Param("provider")
	s.cfgMu.RLock()
	defer s.cfgMu.RUnlock()
	if s.clients[id] == nil || get.Config().ReadOnly() || c.ContentType() != "application/json" {
		AbortForbidden(c)
		return
	}
	if s.starts.Reject(ClientIP(c)) {
		limiter.AbortJSON(c)
		return
	}
	f := socialFlow{provider: id, accountUID: sess.UserUID, uid: sess.ID, step: "callback", verifier: oauth2.GenerateVerifier(), nonce: oauth2.GenerateVerifier()}
	state := s.issue(c, f)
	if state == "" {
		limiter.AbortJSON(c)
		return
	}
	c.JSON(http.StatusOK, gin.H{"url": s.clients[id].AuthURL(state, f.nonce, f.verifier)})
}

// accountCallback never changes the linked account or creates a session on a redirect.
func (s *socialServer) accountCallback(c *gin.Context, f socialFlow, digest string) {
	next := socialFlow{provider: f.provider, accountUID: f.accountUID, uid: f.uid, step: "link", digest: digest}
	flow := s.issue(c, next)
	if flow == "" {
		limiter.AbortJSON(c)
		return
	}
	q := url.Values{"connect": {f.provider}, "challenge": {flow}}
	c.Redirect(http.StatusSeeOther, get.Config().FrontendUri("/settings/account")+"?"+q.Encode())
}

// changeAccountLink checks local credentials again before updating only this account.
// @Summary Confirm or disconnect an identity after reauthentication
// @Tags Authentication
// @Router /api/v1/auth/account/{provider}/confirm [post]
// @Router /api/v1/auth/account/{provider} [delete]
func (s *socialServer) changeAccountLink(c *gin.Context) {
	sess := s.accountSession(c)
	if sess == nil {
		return
	}
	id := c.Param("provider")
	link := c.Request.Method == http.MethodPost
	var in socialCompletion
	LimitRequestBodyBytes(c, MaxSessionRequestBytes)
	if (id != "google" && id != "microsoft" && id != "github") || c.ContentType() != "application/json" || c.ShouldBindJSON(&in) != nil || in.Password == "" {
		c.Status(http.StatusBadRequest)
		return
	}
	r := limiter.Login.RequestN(ClientIP(c), 3)
	if r.Reject() || limiter.Auth.Reject(ClientIP(c)) {
		limiter.AbortJSON(c)
		return
	}
	u := socialAccount(sess.UserUID)
	pw := entity.FindPassword(sess.UserUID)
	if u == nil || pw == nil || pw.Invalid(in.Password) {
		AbortForbidden(c)
		return
	}
	if u.Method().Is(authn.Method2FA) {
		if ok, _, err := u.VerifyPasscode(in.Passcode); err != nil || !ok {
			AbortForbidden(c)
			return
		}
	}
	r.Success()
	if link {
		s.cfgMu.RLock()
		defer s.cfgMu.RUnlock()
		f, ok := s.take(c, in.Flow, "link")
		if !ok || f.accountUID != sess.UserUID || f.uid != sess.ID || s.clients[id] == nil || get.Config().ReadOnly() || sess.VerifyStored() != nil {
			c.Status(http.StatusConflict)
			return
		}
		if err := entity.CreateSocialLink(id, f.digest, sess.UserUID, pw); err != nil {
			c.Status(http.StatusConflict)
			return
		}
		adminAccess.add("linked", u.UserName, id)
		event.AuditInfo([]string{"social login", id, "linked account %s", status.Created}, u.RefID)
	} else {
		result := entity.Db().Where("user_uid = ? AND provider = ?", sess.UserUID, id).Delete(&entity.SocialLink{})
		if result.Error != nil {
			AbortUnexpectedError(c)
			return
		}
		if result.RowsAffected == 0 {
			c.Status(http.StatusNotFound)
			return
		}
		adminAccess.add("unlinked", u.UserName, id)
		event.AuditInfo([]string{"social login", id, "unlinked account %s", status.Deleted}, u.RefID)
	}
	c.Status(http.StatusNoContent)
}
