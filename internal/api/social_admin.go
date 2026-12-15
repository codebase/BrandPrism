package api

import (
	"bytes"
	"encoding/json"
	"maps"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"

	"github.com/gin-gonic/gin"
	"golang.org/x/oauth2"

	"github.com/photoprism/photoprism/internal/auth/social"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/event"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/internal/server/limiter"
	"github.com/photoprism/photoprism/pkg/log/status"
)

// socialAdminInput is write-only. A blank secret keeps an existing credential
// only while its client ID and tenant are unchanged.
type socialAdminInput struct {
	ClientID string `json:"clientId"`
	TenantID string `json:"tenantId"`
	Secret   string `json:"clientSecret"`
	Enabled  bool   `json:"enabled"`
}

// socialSetting is encrypted on disk. A test is specific to the exact issued callback.
type socialSetting struct {
	socialAdminInput
	TestedURL string
	client    socialClient
}

// socialAdminStatus is a deliberate allowlist, separate from the private configuration.
type socialAdminStatus struct {
	ID          string `json:"id"`
	CallbackURL string `json:"callbackUrl"`
	ClientID    string `json:"clientId"`
	TenantID    string `json:"tenantId"`
	Enabled     bool   `json:"enabled"`
	Configured  bool   `json:"configured"`
	Managed     bool   `json:"managed"`
	Tested      bool   `json:"tested"`
}

var socialClientID = regexp.MustCompile(`^[A-Za-z0-9._-]{1,512}$`)
var socialClientSecret = regexp.MustCompile(`^[!-~]+$`)

// callbackURL uses only the canonical site, including its installation subdirectory.
func (s *socialServer) callbackURL(id string) string {
	return s.origin + s.base + id + "/callback"
}

// prepare validates the provider's credentials and binds its client to the fixed redirect.
func (e *socialSetting) prepare(id, callback string) bool {
	if !slices.Contains(socialIDs, id) || !socialClientID.MatchString(e.ClientID) || len(e.Secret) > 2048 || !socialClientSecret.MatchString(e.Secret) ||
		(id == "microsoft" && len(e.TenantID) != 36) || (id != "microsoft" && e.TenantID != "") {
		return false
	}
	client, err := social.New(social.Config{ID: id, ClientID: e.ClientID, ClientSecret: e.Secret, Tenant: e.TenantID, RedirectURL: callback})
	if err != nil {
		return false
	}
	e.client = client
	return true
}

// loadSettings refuses partial configurations and requires another test after moving sites.
func (s *socialServer) loadSettings() error {
	settings, err := s.store.load()
	if err != nil {
		return err
	}
	for id, entry := range settings {
		destination := s.callbackURL(id)
		if !entry.prepare(id, destination) {
			return errSocialStore
		}
		if entry.TestedURL != destination {
			entry.Enabled = false
			entry.TestedURL = ""
		}
		settings[id] = entry
	}
	s.local = settings
	return nil
}

// registerAdmin exposes provider configuration only through first-party admin sessions.
func (s *socialServer) registerAdmin(router *gin.RouterGroup) {
	g := router.Group("/admin/sign-in")
	g.GET("", s.adminSettings)
	g.PUT("/:provider", s.adminSettings)
	g.DELETE("/:provider", s.adminSettings)
	g.POST("/:provider/test", s.adminSettings)
}

// editable protects hosted workspaces, failed ciphertext and read-only servers.
func (s *socialServer) editable() bool {
	return !s.hosted && !s.storeFailed && !get.Config().ReadOnly()
}

// statusView omits all credentials for operator-managed clients, including hosted ones.
func (s *socialServer) statusView() gin.H {
	providers := make([]socialAdminStatus, 0, len(socialIDs))
	for _, id := range socialIDs {
		item := socialAdminStatus{ID: id, Managed: s.managed[id] || s.hosted, Enabled: s.clients[id] != nil, CallbackURL: s.callbackURL(id)}
		if item.Managed {
			item.Configured = item.Enabled
		} else if entry, ok := s.local[id]; ok {
			item.Configured = true
			item.ClientID = entry.ClientID
			item.TenantID = entry.TenantID
			item.Tested = entry.TestedURL == item.CallbackURL
		}
		providers = append(providers, item)
	}
	return gin.H{"providers": providers, "editable": s.editable(), "hosted": s.hosted, "storageError": s.storeFailed}
}

// adminSettings never grants a role, alters password sign-in, or accepts arbitrary endpoints.
// @Summary Inspect and manage workspace sign-in methods
// @Tags Authentication
// @Accept json
// @Produce json
// @Success 200 {object} gin.H
// @Router /api/v1/admin/sign-in [get]
// @Router /api/v1/admin/sign-in/{provider} [put]
// @Router /api/v1/admin/sign-in/{provider} [delete]
// @Router /api/v1/admin/sign-in/{provider}/test [post]
func (s *socialServer) adminSettings(c *gin.Context) {
	session := interactiveAccount(c, true)
	if session == nil {
		return
	}
	if !s.available(c) || c.Request.URL.RawQuery != "" {
		AbortForbidden(c)
		return
	}
	method := c.Request.Method
	if method == http.MethodGet {
		s.cfgMu.RLock()
		view := s.statusView()
		s.cfgMu.RUnlock()
		c.JSON(http.StatusOK, view)
		return
	}
	id := c.Param("provider")
	if !slices.Contains(socialIDs, id) {
		AbortEntityNotFound(c)
		return
	}
	if !s.editable() || s.managed[id] {
		AbortForbidden(c)
		return
	}

	body, ok := readRequestBody(c, 8192)
	if !ok {
		return
	}
	var input socialAdminInput
	var target any = &struct{}{}
	if method == http.MethodPut {
		target = &input
	}
	if len(body) > 0 || method == http.MethodPut {
		decoder := json.NewDecoder(bytes.NewReader(body))
		decoder.DisallowUnknownFields()
		if c.ContentType() != gin.MIMEJSON || !json.Valid(body) || decoder.Decode(target) != nil {
			AbortBadRequest(c)
			return
		}
	}

	if method == http.MethodPost {
		s.beginTest(c, id, session.ID)
		return
	}
	s.cfgMu.Lock()
	defer s.cfgMu.Unlock()
	if !s.editable() || session.VerifyStored() != nil {
		AbortForbidden(c)
		return
	}
	old, exists := s.local[id]
	if method == http.MethodDelete {
		if !exists {
			AbortEntityNotFound(c)
			return
		}
		if !s.publish(id, socialSetting{}) {
			AbortSaveFailed(c)
			return
		}
		adminAccess.add("provider-removed", session.UserName, id)
		event.AuditInfo([]string{"social login", id, "configuration by session %s", status.Deleted}, session.RefID)
	} else {
		next := socialSetting{socialAdminInput: input}
		next.ClientID = strings.TrimSpace(input.ClientID)
		next.TenantID = strings.ToLower(strings.TrimSpace(input.TenantID))
		next.Secret = strings.TrimSpace(input.Secret)
		// Supplying a secret always starts a fresh test, even for the same value.
		if exists && input.Secret == "" && next.ClientID == old.ClientID && next.TenantID == old.TenantID {
			next.Secret = old.Secret
			next.TestedURL = old.TestedURL
		} else if old.Enabled {
			c.AbortWithStatusJSON(http.StatusConflict, gin.H{"details": "disable_before_edit"})
			return
		}
		if !next.prepare(id, s.callbackURL(id)) {
			AbortBadRequest(c)
			return
		}
		if next.Enabled && next.TestedURL != s.callbackURL(id) {
			c.AbortWithStatusJSON(http.StatusConflict, gin.H{"details": "test_required"})
			return
		}
		if !s.publish(id, next) {
			AbortSaveFailed(c)
			return
		}
		action := "provider-added"
		if next.Enabled {
			action = "provider-enabled"
		} else if old.Enabled {
			action = "provider-disabled"
		}
		adminAccess.add(action, session.UserName, id)
		event.AuditInfo([]string{"social login", id, "configuration by session %s", status.Updated}, session.RefID)
	}
	c.JSON(http.StatusOK, s.statusView())
}

// publish commits first, then invalidates that provider's pending logins and tests.
// The caller holds cfgMu for writing. Other providers remain usable throughout.
func (s *socialServer) publish(id string, entry socialSetting) bool {
	settings := maps.Clone(s.local)
	if settings == nil {
		settings = make(map[string]socialSetting)
	}
	if entry.client == nil {
		delete(settings, id)
	} else {
		settings[id] = entry
	}
	if err := s.store.save(settings); err != nil {
		return false
	}
	s.local = settings
	s.revision[id]++
	if entry.Enabled {
		s.clients[id] = entry.client
	} else {
		delete(s.clients, id)
	}
	s.mu.Lock()
	for key, f := range s.flows {
		if f.provider == id {
			delete(s.flows, key)
		}
	}
	s.mu.Unlock()
	return true
}

// beginTest issues a browser-bound challenge distinct from account and login flows.
func (s *socialServer) beginTest(c *gin.Context, id, sessionID string) {
	s.cfgMu.RLock()
	defer s.cfgMu.RUnlock()
	client := s.local[id].client
	if client == nil {
		AbortEntityNotFound(c)
		return
	}
	if s.starts.Reject(ClientIP(c)) {
		limiter.AbortJSON(c)
		return
	}
	f := socialFlow{provider: id, step: "callback", testSession: sessionID, nonce: oauth2.GenerateVerifier(), verifier: oauth2.GenerateVerifier()}
	state := s.issue(c, f)
	if state == "" {
		limiter.AbortJSON(c)
		return
	}
	c.JSON(http.StatusOK, gin.H{"url": client.AuthURL(state, f.nonce, f.verifier)})
}

// finishTest validates the initiating admin session and registry revision after provider I/O.
func (s *socialServer) finishTest(c *gin.Context, f socialFlow, revision uint64) bool {
	session, err := entity.FindSession(f.testSession)
	if err != nil || !session.IsSuperAdmin() || session.VerifyStored() != nil {
		return false
	}
	s.cfgMu.Lock()
	defer s.cfgMu.Unlock()
	id := f.provider
	if !s.available(c) || !s.editable() || get.Config().DisableSettings() || s.managed[id] || s.revision[id] != revision {
		return false
	}
	entry := s.local[id]
	if entry.client == nil {
		return false
	}
	adminAccess.add("provider-tested", session.UserName, id)
	if entry.TestedURL == s.callbackURL(id) {
		return true
	}
	entry.TestedURL = s.callbackURL(id)
	return s.publish(id, entry)
}

// returnTest sends only a display hint. The server enforces actual test status on every enable.
func (s *socialServer) returnTest(c *gin.Context, id string, ok bool) {
	result := "error"
	if ok {
		result = "success"
	}
	q := url.Values{"test": {id}, "result": {result}}
	c.Redirect(http.StatusSeeOther, get.Config().FrontendUri("/admin/sign-in")+"?"+q.Encode())
}
