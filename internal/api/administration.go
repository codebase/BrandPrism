package api

import (
	"net/http"
	"net/url"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/http/header"
)

// interactiveAccount limits sensitive settings to a live, first-party browser session.
func interactiveAccount(c *gin.Context, admin bool) *entity.Session {
	c.Header(header.CacheControl, header.CacheControlNoStore)
	c.Header("Referrer-Policy", "no-referrer")
	c.Header("X-Content-Type-Options", "nosniff")
	conf := get.Config()
	site, err := url.Parse(conf.SiteUrl())
	if err != nil || !strings.EqualFold(site.Host, c.Request.Host) || !libraryBackupTransport(c, conf) ||
		conf.Public() || conf.Demo() || conf.Portal() || conf.DisableSettings() || header.IsCdn(c.Request) {
		AbortForbidden(c)
		return nil
	}
	origins := c.Request.Header.Values(header.Origin)
	sites := c.Request.Header.Values(header.FetchSite)
	if (c.Request.Method != http.MethodGet && len(origins) != 1) || len(origins) > 1 || (len(origins) == 1 && origins[0] != site.Scheme+"://"+site.Host) ||
		len(sites) > 1 || (len(sites) == 1 && sites[0] != "same-origin") {
		AbortForbidden(c)
		return nil
	}
	var s *entity.Session
	if admin {
		s = Auth(c, acl.ResourceConfig, acl.ActionManage)
	} else {
		s = Auth(c, acl.ResourcePassword, acl.ActionUpdate)
	}
	if s.Abort(c) {
		return nil
	}
	provider := s.GetProvider()
	validLogin := provider.SupportsPasswordAuthentication() && authn.GrantPassword.Equal(s.GrantType) || provider.IsFederatedLogin() && authn.GrantAuthorizationCode.Equal(s.GrantType)
	if !validLogin || !s.IsRegistered() || s.HasClient() || s.IsClient() || s.IsApplication() || s.HasScope() || s.VerifyStored() != nil ||
		(admin && (!s.IsSuperAdmin() || s.GetUser().GetBasePath() != "")) {
		AbortForbidden(c)
		return nil
	}
	return s
}

// Administration registers read-only administrative reports and private member management.
func Administration(router *gin.RouterGroup) {
	watchAccountActivity()
	router.GET("/admin/activity", adminActivity)
}

// privateActivation requires the canonical private HTTPS or loopback browser origin.
func privateActivation(c *gin.Context) bool {
	c.Header("Cache-Control", "no-store")
	cfg := get.Config()
	u, err := url.Parse(cfg.SiteUrl())
	return err == nil && !cfg.Public() && !cfg.Portal() && !cfg.Demo() && !cfg.ReadOnly() && !cfg.DisableSettings() &&
		!header.IsCdn(c.Request) && libraryBackupTransport(c, cfg) && strings.EqualFold(c.Request.Host, u.Host) &&
		len(c.Request.Header.Values(header.Origin)) == 1 && c.GetHeader(header.Origin) == u.Scheme+"://"+u.Host && c.ContentType() == "application/json"
}
