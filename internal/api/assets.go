package api

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/clean"
	"github.com/photoprism/photoprism/pkg/i18n"
)

// GetAsset returns asset details as JSON.
//
//	@Summary	returns asset details as JSON
//	@Id			GetAsset
//	@Tags		Assets
//	@Produce	json
//	@Success	200				{object}	entity.Asset
//	@Failure	401,403,404,429	{object}	i18n.Response
//	@Param		uid				path		string	true	"Asset UID"
//	@Router		/api/v1/assets/{uid} [get]
func GetAsset(router *gin.RouterGroup) {
	router.GET("/assets/:uid", func(c *gin.Context) {
		s := Auth(c, acl.ResourceAssets, acl.ActionView)

		if s.Abort(c) {
			return
		}

		uid := clean.UID(c.Param("uid"))
		var asset entity.Asset

		if err := entity.Db().Where("asset_uid = ?", uid).Preload("Versions").Preload("Collections").First(&asset).Error; err != nil {
			AbortEntityNotFound(c)
			return
		}

		c.IndentedJSON(http.StatusOK, asset)
	})
}

// CreateAsset creates a new asset and returns it as JSON.
//
//	@Summary	creates a new asset and returns it as JSON
//	@Id			CreateAsset
//	@Tags		Assets
//	@Accept		json
//	@Produce	json
//	@Success	200						{object}	entity.Asset
//	@Failure	400,401,403,429,500		{object}	i18n.Response
//	@Param		asset					body		entity.Asset	true	"asset to create"
//	@Router		/api/v1/assets [post]
func CreateAsset(router *gin.RouterGroup) {
	router.POST("/assets", func(c *gin.Context) {
		s := Auth(c, acl.ResourceAssets, acl.ActionCreate)

		if s.Abort(c) {
			return
		}

		var asset entity.Asset

		if err := c.BindJSON(&asset); err != nil {
			Abort(c, http.StatusBadRequest, i18n.ErrBadRequest)
			return
		}

		// Set created by from session
		asset.CreatedBy = s.UserUID

		if err := asset.Create(); err != nil {
			Abort(c, http.StatusInternalServerError, i18n.ErrSaveFailed)
			return
		}

		c.JSON(http.StatusOK, asset)
	})
}

// UpdateAsset updates asset details and returns them as JSON.
//
//	@Summary	updates asset details and returns them as JSON
//	@Id			UpdateAsset
//	@Tags		Assets
//	@Accept		json
//	@Produce	json
//	@Success	200						{object}	entity.Asset
//	@Failure	400,401,403,404,429,500	{object}	i18n.Response
//	@Param		uid						path		string			true	"Asset UID"
//	@Param		asset					body		entity.Asset	true	"properties to be updated"
//	@Router		/api/v1/assets/{uid} [put]
func UpdateAsset(router *gin.RouterGroup) {
	router.PUT("/assets/:uid", func(c *gin.Context) {
		s := Auth(c, acl.ResourceAssets, acl.ActionUpdate)

		if s.Abort(c) {
			return
		}

		uid := clean.UID(c.Param("uid"))
		var asset entity.Asset

		if err := entity.Db().Where("asset_uid = ?", uid).First(&asset).Error; err != nil {
			AbortEntityNotFound(c)
			return
		}

		if err := c.BindJSON(&asset); err != nil {
			Abort(c, http.StatusBadRequest, i18n.ErrBadRequest)
			return
		}

		asset.UpdatedBy = s.UserUID

		if err := asset.Save(); err != nil {
			Abort(c, http.StatusInternalServerError, i18n.ErrSaveFailed)
			return
		}

		c.JSON(http.StatusOK, asset)
	})
}

// DeleteAsset soft-deletes an asset.
//
//	@Summary	soft-deletes an asset
//	@Id			DeleteAsset
//	@Tags		Assets
//	@Produce	json
//	@Success	200				{object}	i18n.Response
//	@Failure	401,403,404,429	{object}	i18n.Response
//	@Param		uid				path		string	true	"Asset UID"
//	@Router		/api/v1/assets/{uid} [delete]
func DeleteAsset(router *gin.RouterGroup) {
	router.DELETE("/assets/:uid", func(c *gin.Context) {
		s := Auth(c, acl.ResourceAssets, acl.ActionDelete)

		if s.Abort(c) {
			return
		}

		uid := clean.UID(c.Param("uid"))
		var asset entity.Asset

		if err := entity.Db().Where("asset_uid = ?", uid).First(&asset).Error; err != nil {
			AbortEntityNotFound(c)
			return
		}

		if err := asset.Delete(); err != nil {
			Abort(c, http.StatusInternalServerError, i18n.ErrDeleteFailed)
			return
		}

		c.JSON(http.StatusOK, i18n.NewResponse(http.StatusOK, i18n.MsgPermanentlyDeleted))
	})
}

// SearchAssets searches assets and returns them as JSON.
//
//	@Summary	searches assets and returns them as JSON
//	@Id			SearchAssets
//	@Tags		Assets
//	@Accept		json
//	@Produce	json
//	@Success	200		{array}		entity.Asset
//	@Failure	400,429	{object}	i18n.Response
//	@Router		/api/v1/assets [get]
func SearchAssets(router *gin.RouterGroup) {
	router.GET("/assets", func(c *gin.Context) {
		s := Auth(c, acl.ResourceAssets, acl.ActionSearch)

		if s.Abort(c) {
			return
		}

		var assets []entity.Asset

		// Basic search - can be extended with query parameters
		query := entity.Db().Where("deleted_at IS NULL")

		// Filter by brand if provided
		if brandID := c.Query("brand_id"); brandID != "" {
			query = query.Where("brand_id = ?", brandID)
		}

		// Filter by asset type if provided
		if assetType := c.Query("type"); assetType != "" {
			query = query.Where("asset_type = ?", assetType)
		}

		// Filter by approval state if provided
		if state := c.Query("approval_state"); state != "" {
			query = query.Where("approval_state = ?", state)
		}

		// Pagination
		limit := 100
		offset := 0
		if countStr := c.Query("count"); countStr != "" {
			if count, err := strconv.Atoi(countStr); err == nil {
				limit = count
			}
		}
		if offsetStr := c.Query("offset"); offsetStr != "" {
			if off, err := strconv.Atoi(offsetStr); err == nil {
				offset = off
			}
		}

		if err := query.Limit(limit).Offset(offset).Order("created_at DESC").Find(&assets).Error; err != nil {
			Abort(c, http.StatusInternalServerError, i18n.ErrUnexpected)
			return
		}

		c.JSON(http.StatusOK, assets)
	})
}
