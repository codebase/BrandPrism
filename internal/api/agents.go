package api

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/auth/oauth"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/form"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/clean"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/http/scheme"
	"github.com/photoprism/photoprism/pkg/rnd"
)

type agentAccess struct {
	Assets   bool `json:"assets"`
	Briefs   bool `json:"briefs"`
	Download bool `json:"download"`
	Submit   bool `json:"submit"`
	Version  bool `json:"version"`
}

type agentRegistration struct {
	agentAccess
	Name     string `json:"name"`
	Callback string `json:"callback"`
	BrandUID string `json:"brandUID"`
}

type agentResponse struct {
	entity.AgentPolicy
	Name      string `json:"name"`
	Callback  string `json:"callback"`
	Endpoint  string `json:"endpoint"`
	Scopes    string `json:"scopes"`
	Connected bool   `json:"connected"`
}

const agentOwnerSessionKey = "agent_owner_session"

type agentActivityResponse struct {
	entity.AgentActivity
	Submission *agentSubmissionInfo `json:"submission,omitempty" gorm:"-"`
}

type agentSubmissionInfo struct {
	Title         string               `json:"title"`
	Version       int                  `json:"version"`
	Current       bool                 `json:"current"`
	ApprovalState entity.ApprovalState `json:"approvalState,omitempty"`
}

// Agents registers the owner's guided OAuth client setup and activity history.
func Agents(router *gin.RouterGroup) {
	group := router.Group("/agents", authorizeAgentOwner)
	group.GET("", listAgents)
	group.POST("", registerAgent)
	group.PATCH("/:uid", rotateAgent)
	group.DELETE("/:uid", disableAgent)
	group.GET("/:uid/activity", listAgentActivity)
}

// Only an interactive unrestricted owner can grant file permissions. A client
// credential, API token or scoped MCP session cannot authorize another agent.
func authorizeAgentOwner(c *gin.Context) {
	c.Header(header.CacheControl, header.CacheControlNoStore)
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Referrer-Policy", "no-referrer")
	conf := get.Config()
	if !libraryBackupTransport(c, conf) || conf.Public() || conf.Demo() || conf.Portal() || conf.DisableSettings() {
		AbortForbidden(c)
		return
	}
	s := Auth(c, acl.ResourceConfig, acl.ActionManage)
	if s.Abort(c) {
		return
	}
	provider := s.GetProvider()
	login := (provider.SupportsPasswordAuthentication() && authn.GrantPassword.Equal(s.GrantType)) ||
		(provider.IsFederatedLogin() && authn.GrantAuthorizationCode.Equal(s.GrantType))
	if !login || !s.IsSuperAdmin() || !s.IsRegistered() || s.IsClient() || s.IsApplication() || s.HasScope() || s.HasClient() ||
		s.GetUser().GetBasePath() != "" || s.VerifyStored() != nil {
		AbortForbidden(c)
		return
	}
	if c.Request.Method != http.MethodGet {
		if !agentOriginAllowed(c) {
			AbortForbidden(c)
			return
		}
		// Owners can still revoke existing access when MCP is turned off.
		if c.Request.Method != http.MethodDelete && (conf.ReadOnly() || conf.DisableMCP() || !conf.OAuthAppsEnabled() || !s.GetUser().CanUseMCP()) {
			AbortForbidden(c)
			return
		}
	}
	c.Set(agentOwnerSessionKey, s)
	c.Next()
}

func agentOriginAllowed(c *gin.Context) bool {
	if sites := c.Request.Header.Values(header.FetchSite); len(sites) > 1 || len(sites) == 1 && !strings.EqualFold(sites[0], "same-origin") {
		return false
	}
	if origins := c.Request.Header.Values(header.Origin); len(origins) > 1 || len(origins) == 1 && !strings.EqualFold(origins[0]+"/", scheme.OriginURL(get.Config().SiteUrl())) {
		return false
	}
	if c.Request.Method == http.MethodDelete {
		return c.Request.ContentLength == 0
	}
	return c.ContentType() == "application/json"
}

func agentPage(c *gin.Context) (count, offset int, ok bool) {
	count, e1 := strconv.Atoi(c.DefaultQuery("count", "100"))
	offset, e2 := strconv.Atoi(c.DefaultQuery("offset", "0"))
	if e1 != nil || e2 != nil || count < 1 || count > 1000 || offset < 0 {
		AbortBadRequest(c)
		return 0, 0, false
	}
	return count, offset, true
}

func describeAgent(policy entity.AgentPolicy, client *entity.Client, connected bool) agentResponse {
	item := agentResponse{AgentPolicy: policy, Endpoint: get.Config().OAuthResourceUrl()}
	if client == nil || !client.IsApp() || len(client.RedirectURIs()) != 1 {
		item.Disabled = true
		return item
	}
	item.Name = client.Name()
	item.Callback = client.RedirectURIs()[0]
	item.Scopes = client.Scope()
	item.Disabled = policy.Disabled || client.Disabled()
	item.Connected = connected && !item.Disabled
	return item
}

// @Summary List managed OAuth clients
// @Tags Agents
// @Param brand_uid query string false "Filter managed clients by their saved brand"
// @Param count query int false "Page size (1–1000)" default(100)
// @Param offset query int false "Start index" default(0)
// @Router /api/v1/agents [get]
func listAgents(c *gin.Context) {
	count, offset, ok := agentPage(c)
	if !ok {
		return
	}
	var policies []entity.AgentPolicy
	db := entity.Db().WithContext(c.Request.Context())
	if uid, provided := c.GetQuery("brand_uid"); provided {
		if !rnd.IsUID(uid, entity.BrandUID) {
			AbortBadRequest(c)
			return
		}
		db = db.Where("brand_uid = ?", uid)
	}
	if err := db.Order("disabled ASC, created_at DESC, client_uid").Limit(count).Offset(offset).Find(&policies).Error; err != nil {
		AbortUnexpectedError(c)
		return
	}
	uids := make([]string, 0, len(policies))
	for _, p := range policies {
		uids = append(uids, p.ClientUID)
	}
	items := make([]agentResponse, 0, len(policies))
	if len(uids) > 0 {
		var clients []entity.Client
		if err := entity.Db().Where("client_uid IN ?", uids).Find(&clients).Error; err != nil {
			AbortUnexpectedError(c)
			return
		}
		byID := make(map[string]*entity.Client, len(clients))
		for i := range clients {
			byID[clients[i].ClientUID] = &clients[i]
		}
		grants, err := entity.CountClientGrants(uids)
		if err != nil {
			AbortUnexpectedError(c)
			return
		}
		for _, p := range policies {
			items = append(items, describeAgent(p, byID[p.ClientUID], grants[p.ClientUID] > 0))
		}
	}
	c.JSON(http.StatusOK, items)
}

func agentTarget(c *gin.Context) *entity.AgentPolicy {
	p, err := entity.FindAgentPolicy(c.Param("uid"))
	if errors.Is(err, gorm.ErrRecordNotFound) {
		AbortEntityNotFound(c)
		return nil
	} else if err != nil {
		AbortUnexpectedError(c)
		return nil
	}
	if p == nil {
		AbortEntityNotFound(c)
	}
	return p
}

// @Summary List recent agent actions without file contents or prompts
// @Tags Agents
// @Param uid path string true "Agent client ID"
// @Param filter query string false "Show committed uploads and revisions only" Enums(submissions)
// @Param count query int false "Page size (1–1000)" default(100)
// @Param offset query int false "Start index" default(0)
// @Router /api/v1/agents/{uid}/activity [get]
func listAgentActivity(c *gin.Context) {
	p := agentTarget(c)
	if p == nil {
		return
	}
	count, offset, ok := agentPage(c)
	if !ok {
		return
	}
	db := entity.Db().WithContext(c.Request.Context())
	activity := db.Model(&entity.AgentActivity{}).Where("client_uid = ?", p.ClientUID)
	if filters, provided := c.GetQueryArray("filter"); provided {
		if len(filters) != 1 || filters[0] != "submissions" {
			AbortBadRequest(c)
			return
		}
		// Filter receipt events before pagination. Retain the historical IDs
		// even when the owner can no longer see the submitted file.
		activity = activity.Where("outcome = ? AND action IN ?", "allowed", []string{"upload_asset", "create_asset_version"}).
			Where("LENGTH(asset_uid) > 0 AND LENGTH(version_uid) > 0")
	}
	items := make([]agentActivityResponse, 0)
	if err := activity.Order("id DESC").Limit(count).Offset(offset).Find(&items).Error; err != nil {
		AbortUnexpectedError(c)
		return
	}
	owner, _ := c.Get(agentOwnerSessionKey)
	s, _ := owner.(*entity.Session)
	if err := describeAgentSubmissions(db, s, p, items); err != nil {
		AbortUnexpectedError(c)
		return
	}
	c.JSON(http.StatusOK, items)
}

// Only committed submissions carry immutable version IDs. Resolve the current
// title for the owner without requiring a live client or retaining it in history.
func describeAgentSubmissions(db *gorm.DB, s *entity.Session, p *entity.AgentPolicy, items []agentActivityResponse) error {
	if s == nil || !s.IsSuperAdmin() || !assetTeamSession(s) || !assetManager(s) || !assetGrant(s, acl.ActionView) ||
		!rnd.IsUID(p.BrandUID, entity.BrandUID) {
		return nil
	}
	byVersion := make(map[string][]int)
	var ids []string
	for i, item := range items {
		if item.ClientUID != p.ClientUID || item.Outcome != "allowed" || (item.Action != "upload_asset" && item.Action != "create_asset_version") ||
			!rnd.IsUID(item.AssetUID, entity.AssetUID) || !rnd.IsUID(item.VersionUID, entity.AssetVersionUID) {
			continue
		}
		if _, ok := byVersion[item.VersionUID]; !ok {
			ids = append(ids, item.VersionUID)
		}
		byVersion[item.VersionUID] = append(byVersion[item.VersionUID], i)
	}
	// Bound the parameter count for a full 1,000-event page on SQLite.
	for len(ids) > 0 {
		n := min(500, len(ids))
		var rows []struct {
			AssetUID      string `gorm:"column:asset_uid"`
			VersionUID    string `gorm:"column:version_uid"`
			Title         string
			VersionNumber int
			IsCurrent     bool
			ApprovalState entity.ApprovalState
		}
		err := visibleAssets(db, s).
			Select("assets.asset_uid, v.version_uid, assets.asset_title AS title, v.version_number, v.version_uid = assets.version_uid AS is_current, assets.approval_state").
			Joins("JOIN brands b ON b.brand_uid = assets.brand_id AND b.deleted_at IS NULL").
			Joins("JOIN asset_versions v ON v.asset_id = assets.asset_uid AND v.created_by = assets.created_by").
			Where("assets.brand_id = ? AND v.version_uid IN ? AND v.version_number > 0", p.BrandUID, ids[:n]).
			Where("((v.version_number = assets.version AND v.version_uid = assets.version_uid) OR (v.version_number < assets.version AND v.version_uid <> assets.version_uid))").
			Find(&rows).Error
		if err != nil {
			return err
		}
		for _, row := range rows {
			for _, i := range byVersion[row.VersionUID] {
				item := &items[i]
				if item.AssetUID != row.AssetUID || (item.Action == "upload_asset") != (row.VersionNumber == 1) {
					continue
				}
				item.Submission = &agentSubmissionInfo{Title: row.Title, Version: row.VersionNumber, Current: row.IsCurrent}
				if row.IsCurrent {
					item.Submission.ApprovalState = row.ApprovalState
				}
			}
		}
		ids = ids[n:]
	}
	return nil
}

// @Summary Register a public OAuth app restricted to one saved brand
// @Tags Agents
// @Router /api/v1/agents [post]
func registerAgent(c *gin.Context) {
	var in agentRegistration
	if readAssetJSON(c, &in) != nil {
		AbortBadRequest(c)
		return
	}
	saveAgent(c, in, "")
}

// @Summary Rotate permissions and require new OAuth consent
// @Tags Agents
// @Param uid path string true "Agent client ID"
// @Router /api/v1/agents/{uid} [patch]
func rotateAgent(c *gin.Context) {
	p := agentTarget(c)
	if p == nil {
		return
	}
	client := entity.FindClientByUID(p.ClientUID)
	if p.Disabled || client == nil || client.Disabled() || !client.IsApp() || len(client.RedirectURIs()) != 1 {
		AbortEntityNotFound(c)
		return
	}
	var access agentAccess
	if readAssetJSON(c, &access) != nil {
		AbortBadRequest(c)
		return
	}
	saveAgent(c, agentRegistration{agentAccess: access, Name: client.Name(), Callback: client.RedirectURIs()[0], BrandUID: p.BrandUID}, p.ClientUID)
}

func saveAgent(c *gin.Context, in agentRegistration, retire string) {
	name := strings.TrimSpace(in.Name)
	callback := strings.TrimSpace(in.Callback)
	if name == "" || utf8.RuneCountInString(name) > 80 || clean.Name(name) != name || !rnd.IsUID(in.BrandUID, entity.BrandUID) ||
		strings.ContainsAny(callback, "?#") || (!in.Assets && (in.Briefs || in.Download || in.Submit)) || (in.Version && !in.Submit) {
		AbortBadRequest(c)
		return
	}
	frm := form.NewClient()
	frm.ClientName = name
	frm.AuthMethod = authn.MethodPKCE.String()
	frm.AuthScope = "mcp brands"
	if in.Assets {
		frm.AuthScope += " assets"
	}
	frm.RedirectURIs = []string{callback}
	if oauth.ValidateClientForm(frm) != nil {
		AbortBadRequest(c)
		return
	}
	client := entity.NewClient().SetFormValues(frm)
	policy := &entity.AgentPolicy{
		BrandUID: in.BrandUID, Assets: in.Assets, Briefs: in.Briefs,
		Download: in.Download, Submit: in.Submit, Version: in.Version,
	}
	if err := entity.SaveAgentRegistration(client, policy, retire); err != nil {
		agentRegistrationError(c, err)
		return
	}
	c.JSON(http.StatusCreated, describeAgent(*policy, client, false))
}

func agentRegistrationError(c *gin.Context, err error) {
	if errors.Is(err, entity.ErrClientNotFound) || errors.Is(err, gorm.ErrRecordNotFound) {
		AbortEntityNotFound(c)
		return
	}
	AbortUnexpectedError(c)
}

// @Summary Disable a managed agent and revoke its OAuth grants
// @Tags Agents
// @Param uid path string true "Agent client ID"
// @Router /api/v1/agents/{uid} [delete]
func disableAgent(c *gin.Context) {
	p := agentTarget(c)
	if p == nil {
		return
	}
	if err := entity.SaveAgentRegistration(nil, nil, p.ClientUID); err != nil {
		agentRegistrationError(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}
