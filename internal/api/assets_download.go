package api

import (
	"fmt"
	"net/http"
	"path/filepath"

	"github.com/gin-gonic/gin"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/internal/thumb"
	"github.com/photoprism/photoprism/pkg/clean"
	"github.com/photoprism/photoprism/pkg/fs"
	"github.com/photoprism/photoprism/pkg/i18n"
)

// DownloadAsset handles asset downloads with optional resizing.
//
//	@Summary	downloads an asset with optional size/format options
//	@Id			DownloadAsset
//	@Tags		Assets
//	@Produce	application/octet-stream
//	@Success	200					{file}	application/octet-stream
//	@Failure	403,404,429			{object}	i18n.Response
//	@Param		uid					path		string	true	"Asset UID"
//	@Param		size				query		string	false	"Size: small (240x240), medium (800x600), large (1920x1080), full (default)"
//	@Router		/api/v1/assets/{uid}/download [get]
func DownloadAsset(router *gin.RouterGroup) {
	router.GET("/assets/:uid/download", func(c *gin.Context) {
		s := Auth(c, acl.ResourceAssets, acl.ActionDownload)

		if s.Abort(c) {
			return
		}

		uid := clean.UID(c.Param("uid"))
		var asset entity.Asset

		if err := entity.Db().Where("asset_uid = ?", uid).First(&asset).Error; err != nil {
			AbortEntityNotFound(c)
			return
		}

		// Get requested size
		size := c.Query("size")
		if size == "" {
			size = "full"
		}

		conf := get.Config()
		filePath := filepath.Join(conf.OriginalsPath(), asset.FilePath, asset.FileName)

		if !fs.FileExists(filePath) {
			Abort(c, http.StatusNotFound, i18n.ErrFileNotFound)
			return
		}

		// For full size, serve the original file
		if size == "full" {
			c.Header("Content-Disposition", fmt.Sprintf("attachment; filename=%s", clean.Log(asset.FileName)))
			c.File(filePath)
			return
		}

		// Map size to dimensions
		var width, height int
		switch size {
		case "small":
			width, height = 240, 240
		case "medium":
			width, height = 800, 600
		case "large":
			width, height = 1920, 1080
		default:
			width, height = 800, 600
		}

		// Generate thumbnail using existing thumb system
		thumbPath, err := thumb.FromFile(filePath, asset.FileHash, conf.ThumbCachePath(), width, height, 0, thumb.ResampleFit)
		if err != nil {
			log.Errorf("asset: failed to create thumb for %s (%s)", uid, err)
			// Fall back to original
			c.Header("Content-Disposition", fmt.Sprintf("attachment; filename=%s", clean.Log(asset.FileName)))
			c.File(filePath)
			return
		}

		// Serve the thumbnail
		ext := filepath.Ext(asset.FileName)
		downloadName := fmt.Sprintf("%s_%s%s", asset.FileName[:len(asset.FileName)-len(ext)], size, ext)
		c.Header("Content-Disposition", fmt.Sprintf("attachment; filename=%s", clean.Log(downloadName)))
		c.File(thumbPath)
	})
}

// GetAssetRenditions returns available renditions for an asset.
//
//	@Summary	returns available renditions for an asset
//	@Id			GetAssetRenditions
//	@Tags		Assets
//	@Produce	json
//	@Success	200					{array}		entity.AssetRendition
//	@Failure	401,403,404,429		{object}	i18n.Response
//	@Param		uid					path		string	true	"Asset UID"
//	@Router		/api/v1/assets/{uid}/renditions [get]
func GetAssetRenditions(router *gin.RouterGroup) {
	router.GET("/assets/:uid/renditions", func(c *gin.Context) {
		s := Auth(c, acl.ResourceAssets, acl.ActionView)

		if s.Abort(c) {
			return
		}

		uid := clean.UID(c.Param("uid"))
		var renditions []entity.AssetRendition

		if err := entity.Db().Where("asset_id = ?", uid).Find(&renditions).Error; err != nil {
			c.JSON(http.StatusOK, []entity.AssetRendition{})
			return
		}

		c.JSON(http.StatusOK, renditions)
	})
}

// CreateAssetRendition generates a new rendition for an asset.
//
//	@Summary	generates a new rendition for an asset
//	@Id			CreateAssetRendition
//	@Tags		Assets
//	@Accept		json
//	@Produce	json
//	@Success	200						{object}	entity.AssetRendition
//	@Failure	400,401,403,404,429,500	{object}	i18n.Response
//	@Param		uid						path		string						true	"Asset UID"
//	@Param		preset					body		entity.RenditionPreset		true	"Rendition preset"
//	@Router		/api/v1/assets/{uid}/renditions [post]
func CreateAssetRendition(router *gin.RouterGroup) {
	router.POST("/assets/:uid/renditions", func(c *gin.Context) {
		s := Auth(c, acl.ResourceAssets, acl.ActionCreate)

		if s.Abort(c) {
			return
		}

		uid := clean.UID(c.Param("uid"))
		var asset entity.Asset

		if err := entity.Db().Where("asset_uid = ?", uid).First(&asset).Error; err != nil {
			AbortEntityNotFound(c)
			return
		}

		var req struct {
			Preset entity.RenditionPreset `json:"preset"`
		}

		if err := c.BindJSON(&req); err != nil {
			Abort(c, http.StatusBadRequest, i18n.ErrBadRequest)
			return
		}

		rendition := entity.NewAssetRendition(uid, req.Preset)

		if err := rendition.Create(); err != nil {
			Abort(c, http.StatusInternalServerError, i18n.ErrSaveFailed)
			return
		}

		c.JSON(http.StatusOK, rendition)
	})
}
