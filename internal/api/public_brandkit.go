package api

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/txt"
)

// GetPublicBrandKit returns the public brand kit page.
//
//	@Summary	returns the public brand kit page
//	@Id			GetPublicBrandKit
//	@Tags		Public
//	@Produce	json
//	@Success	200		{object}	map[string]interface{}
//	@Failure	404		{object}	map[string]interface{}
//	@Param		slug	path		string	true	"Brand slug"
//	@Router		/api/v1/public/brands/{slug}/kit [get]
func GetPublicBrandKit(router *gin.RouterGroup) {
	router.GET("/public/brands/:slug/kit", func(c *gin.Context) {
		slug := txt.Slug(c.Param("slug"))
		brand := entity.FindBrandBySlug(slug)

		if brand == nil {
			c.JSON(http.StatusNotFound, gin.H{
				"error": "Brand not found",
			})
			return
		}

		// Get published brand assets
		var assets []entity.Asset
		entity.Db().Where("brand_id = ? AND version = 0 AND deleted_at IS NULL AND approval_state = ?",
			brand.BrandUID, entity.ApprovalStatePublished).
			Limit(50).
			Find(&assets)

		c.JSON(http.StatusOK, gin.H{
			"brand":  brand,
			"assets": assets,
			"sections": gin.H{
				"logos":      filterAssetsByType(assets, entity.AssetTypeImage),
				"vectors":    filterAssetsByType(assets, entity.AssetTypeVector),
				"documents":  filterAssetsByType(assets, entity.AssetTypeDocument),
				"guidelines": brand.BrandDescription,
			},
			"colors": gin.H{
				"primary":   brand.PrimaryColor,
				"secondary": brand.SecondaryColor,
			},
		})
	})
}

// GetPublicPressKit returns the public press kit page.
//
//	@Summary	returns the public press kit page
//	@Id			GetPublicPressKit
//	@Tags		Public
//	@Produce	json
//	@Success	200		{object}	map[string]interface{}
//	@Failure	404		{object}	map[string]interface{}
//	@Param		slug	path		string	true	"Brand slug"
//	@Router		/api/v1/public/brands/{slug}/press [get]
func GetPublicPressKit(router *gin.RouterGroup) {
	router.GET("/public/brands/:slug/press", func(c *gin.Context) {
		slug := txt.Slug(c.Param("slug"))
		brand := entity.FindBrandBySlug(slug)

		if brand == nil {
			c.JSON(http.StatusNotFound, gin.H{
				"error": "Brand not found",
			})
			return
		}

		// Get press assets
		var assets []entity.Asset
		entity.Db().Where("brand_id = ? AND version = 0 AND deleted_at IS NULL AND approval_state = ?",
			brand.BrandUID, entity.ApprovalStatePublished).
			Limit(50).
			Find(&assets)

		c.JSON(http.StatusOK, gin.H{
			"brand":       brand,
			"assets":      assets,
			"boilerplate": brand.BrandDescription,
			"contact": gin.H{
				"email": "press@example.com",
			},
		})
	})
}

// GetPublicDeck returns the public pitch deck page.
//
//	@Summary	returns the public pitch deck page
//	@Id			GetPublicDeck
//	@Tags		Public
//	@Produce	json
//	@Success	200		{object}	map[string]interface{}
//	@Failure	404		{object}	map[string]interface{}
//	@Param		slug	path		string	true	"Deck slug"
//	@Router		/api/v1/public/decks/{slug} [get]
func GetPublicDeck(router *gin.RouterGroup) {
	router.GET("/public/decks/:slug", func(c *gin.Context) {
		slug := txt.Slug(c.Param("slug"))

		// For now, return placeholder - deck entity can be added later
		c.JSON(http.StatusOK, gin.H{
			"deck": gin.H{
				"slug":        slug,
				"title":       "Pitch Deck",
				"description": "Company pitch deck",
				"version":     "1.0.0",
			},
			"slides": []gin.H{},
		})
	})
}

// GetPublicAsset returns a public asset view with curated renditions.
//
//	@Summary	returns a public asset view with curated renditions
//	@Id			GetPublicAsset
//	@Tags		Public
//	@Produce	json
//	@Success	200			{object}	map[string]interface{}
//	@Failure	404			{object}	map[string]interface{}
//	@Param		uid			path		string	true	"Asset UID"
//	@Router		/api/v1/public/assets/{uid} [get]
func GetPublicAsset(router *gin.RouterGroup) {
	router.GET("/public/assets/:uid", func(c *gin.Context) {
		uid := c.Param("uid")
		asset := entity.FindAsset(uid)

		if asset == nil || asset.Version != 0 || asset.ApprovalState != entity.ApprovalStatePublished {
			c.JSON(http.StatusNotFound, gin.H{
				"error": "Asset not found or not published",
			})
			return
		}

		// Get renditions
		var renditions []entity.AssetRendition
		entity.Db().Where("asset_id = ?", uid).Find(&renditions)

		c.JSON(http.StatusOK, gin.H{
			"asset":      asset,
			"renditions": renditions,
			"download": gin.H{
				"small":  "/api/v1/assets/" + uid + "/download?size=small",
				"medium": "/api/v1/assets/" + uid + "/download?size=medium",
				"large":  "/api/v1/assets/" + uid + "/download?size=large",
				"full":   "/api/v1/assets/" + uid + "/download?size=full",
			},
		})
	})
}

// filterAssetsByType filters assets by type.
func filterAssetsByType(assets []entity.Asset, assetType entity.AssetType) []entity.Asset {
	var filtered []entity.Asset
	for _, asset := range assets {
		if asset.AssetType == assetType {
			filtered = append(filtered, asset)
		}
	}
	return filtered
}
