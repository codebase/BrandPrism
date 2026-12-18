package api

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/pkg/i18n"
)

// Connect rejects legacy Hub activation without reading a token or modifying the instance.
//
//	@Summary	rejects retired Hub activation requests
//	@Id			ConnectService
//	@Tags		Config
//	@Produce	json
//	@Param		name			path	string	true	"legacy service name"
//	@Failure	400,401,403,413	{object}	i18n.Response
//	@Deprecated
//	@Router		/api/v1/connect/{name} [put]
func Connect(router *gin.RouterGroup) {
	router.PUT("/connect/:name", func(c *gin.Context) {
		if c.Request.ContentLength > MaxAuthRequestBytes {
			AbortRequestTooLarge(c, i18n.ErrAccountConnect)
			return
		}
		if c.Param("name") != "hub" {
			Abort(c, http.StatusBadRequest, i18n.ErrAccountConnect)
			return
		}
		if get.Config().Public() {
			Abort(c, http.StatusForbidden, i18n.ErrPublic)
			return
		}
		s := Auth(c, acl.ResourceConfig, acl.ActionUpdate)
		if s.Abort(c) {
			return
		}
		if !s.IsSuperAdmin() {
			AbortForbidden(c)
			return
		}
		AbortFeatureDisabled(c)
	})
}
