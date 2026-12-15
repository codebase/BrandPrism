package api

import (
	"crypto/hmac"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/go-webauthn/webauthn/webauthn"

	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/event"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/clean"
	"github.com/photoprism/photoprism/pkg/log/status"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// beginLogin requests discoverable credentials without disclosing any account identifiers.
//
// @Summary Start a user-verified passkey login
// @Tags Authentication
// @Router /api/v1/passkeys/login/begin [post]
func (s *passkeyServer) beginLogin(c *gin.Context) {
	options, data, err := s.auth.BeginDiscoverableLogin()
	if err != nil {
		denyPasskey(c)
		return
	}
	if s.issue(c, passkeyFlow{step: "login", challenge: data}) {
		c.JSON(http.StatusOK, options)
	}
}

// lookup resolves an opaque user handle only for the owner of the presented credential ID.
func (s *passkeyServer) lookup(rawID, handle []byte) (webauthn.User, error) {
	key, credential, err := s.store.Find(rnd.Sha256(rawID))
	if err != nil {
		return nil, authn.ErrInvalidCredentials
	}
	owner := &passkeyOwner{user: socialAccount(key.UserUID), record: key, keys: webauthn.Credentials{*credential}}
	if owner.user == nil || !hmac.Equal(owner.WebAuthnID(), handle) {
		return nil, authn.ErrInvalidCredentials
	}
	return owner, nil
}

// finishLogin verifies the signature and advances the counter before any additional MFA step.
//
// @Summary Verify a passkey assertion
// @Tags Authentication
// @Router /api/v1/passkeys/login/finish [post]
func (s *passkeyServer) finishLogin(c *gin.Context) {
	f, ok := s.consume(c, "login")
	if !ok {
		denyPasskey(c)
		return
	}
	user, cred, err := s.auth.FinishPasskeyLogin(s.lookup, *f.challenge, c.Request)
	owner, ok := user.(*passkeyOwner)
	if err != nil || !ok || cred == nil || cred.Authenticator.CloneWarning {
		denyPasskey(c)
		return
	}
	revision, err := s.store.Advance(*owner.record, cred)
	if err != nil {
		denyPasskey(c)
		return
	}
	grant := passkeyFlow{step: "verify", uid: owner.user.UserUID, credentialID: owner.record.ID, revision: revision, method: owner.user.Method()}
	if grant.method.Is(authn.Method2FA) {
		if s.issue(c, grant) {
			c.JSON(http.StatusAccepted, gin.H{"passcode": true})
		}
		return
	}
	s.createSession(c, grant, owner.user)
}

// verify permits one attempt with the existing TOTP or recovery code after the assertion.
//
// @Summary Verify the second factor for a passkey login
// @Tags Authentication
// @Router /api/v1/passkeys/login/verify [post]
func (s *passkeyServer) verify(c *gin.Context) {
	f, ok := s.consume(c, "verify")
	var in passkeyConfirmation
	if !ok || c.ShouldBindJSON(&in) != nil || !f.method.Is(authn.Method2FA) {
		denyPasskey(c)
		return
	}
	u := socialAccount(f.uid)
	if u == nil || !u.Method().Is(authn.Method2FA) || !s.current(f) {
		denyPasskey(c)
		return
	}
	if valid, _, err := u.VerifyPasscode(clean.Passcode(in.Passcode)); !valid || err != nil {
		denyPasskey(c)
		return
	}
	s.createSession(c, f, u)
}

// current rejects revoked, replaced or stale credentials including password changes.
func (s *passkeyServer) current(f passkeyFlow) bool {
	key, _, err := s.store.Find(f.credentialID)
	return err == nil && key.UserUID == f.uid && key.Revision == f.revision
}

// createSession uses the existing interactive session lifecycle and rechecks concurrent revocation.
func (s *passkeyServer) createSession(c *gin.Context, f passkeyFlow, u *entity.User) {
	sess := get.Session().New(c)
	sess.SetProvider(authn.ProviderSocial)
	sess.SetMethod(u.Method())
	sess.SetUser(u)
	sess.SetGrantType(authn.GrantAuthorizationCode)
	saved, err := get.Session().Save(sess)
	if err != nil || saved == nil {
		entity.PreviewToken.Unset(sess.ID)
		denyPasskey(c)
		return
	}
	current := socialAccount(f.uid)
	if current == nil || current.Method() != f.method || saved.UserUID != f.uid || current.AclRole() != u.AclRole() || !s.current(f) {
		if saved.Delete() != nil {
			entity.PreviewToken.Unset(saved.ID)
			event.AuditErr([]string{"passkey", "session cleanup", status.Failed})
		}
		denyPasskey(c)
		return
	}
	u.UpdateLoginTime()
	ip := ClientIP(c)
	event.SessionInfo(event.SessionEvent{ClientIP: ip, RefID: saved.RefID, UserName: u.UserName, Action: event.SessionLogin, Provider: "passkey", Outcome: status.Created})
	event.LoginInfo(ip, "passkey", u.UserName, UserAgent(c))
	SetSessionCookie(c, saved)
	c.JSON(http.StatusOK, CreateSessionResponse(saved.AuthToken(), saved, get.Config().ClientSession(saved)))
}
