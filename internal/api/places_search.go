package api

import (
	"github.com/gin-gonic/gin"

	"github.com/photoprism/photoprism/internal/auth/acl"
)

// GetPlacesSearch registers the retired remote place search endpoint.
//
//	@Summary	rejects retired remote place search requests
//	@Id			GetPlacesSearch
//	@Tags		Places
//	@Produce	json
//	@Failure	401,403	{object}	i18n.Response
//	@Deprecated
//	@Router		/api/v1/places/search [get]
func GetPlacesSearch(router *gin.RouterGroup) {
	router.GET("/places/search", disabledPlaces)
}

// disabledPlaces retains the resource check without reading or forwarding queries or coordinates.
func disabledPlaces(c *gin.Context) {
	s := AuthAny(c, acl.ResourcePlaces, acl.Permissions{acl.ActionSearch, acl.ActionView, acl.ActionUse})
	if s.Abort(c) {
		return
	}
	AbortFeatureDisabled(c)
}
