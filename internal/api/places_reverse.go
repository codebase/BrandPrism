package api

import "github.com/gin-gonic/gin"

// GetPlacesReverse registers the retired remote reverse geocoding endpoint.
//
//	@Summary	rejects retired reverse geocoding requests
//	@Id			GetPlacesReverse
//	@Tags		Places
//	@Produce	json
//	@Failure	401,403	{object}	i18n.Response
//	@Deprecated
//	@Router		/api/v1/places/reverse [get]
func GetPlacesReverse(router *gin.RouterGroup) {
	router.GET("/places/reverse", disabledPlaces)
}
