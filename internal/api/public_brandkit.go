package api

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/txt"
)

// Anonymous responses have an explicit field list. Adding a field to a private
// entity must never make it public, including in grouped assets and renditions.
type publicKitBrand struct {
	BrandUID         string `gorm:"column:brand_uid" json:"UID"`
	BrandName        string `json:"Name"`
	BrandSlug        string `json:"Slug"`
	BrandDescription string `json:"Description,omitempty"`
	PrimaryColor     string `json:"PrimaryColor,omitempty"`
	SecondaryColor   string `json:"SecondaryColor,omitempty"`
}

type publicKitAsset struct {
	AssetUID   string           `gorm:"column:asset_uid" json:"UID"`
	AssetType  entity.AssetType `json:"Type"`
	AssetTitle string           `json:"Title"`
	MimeType   string
	FileSize   int64
}

type publicKitRendition struct {
	RenditionUID     string `gorm:"column:rendition_uid" json:"UID"`
	Preset           entity.RenditionPreset
	MimeType         string
	FileSize         int64
	Width, Height    int
	WatermarkApplied bool
}

// Versioned files use the managed review and sharing workflow, even if the
// parent brand has an independently published public kit.
func publicKitAssets(db *gorm.DB) *gorm.DB {
	brands := db.Model(&entity.Brand{}).Select("brand_uid").Where("public_kit = ?", true)
	return db.Model(&entity.Asset{}).Select("asset_uid, asset_title, asset_type, mime_type, file_size").
		Where("brand_id IN (?) AND version = 0 AND approval_state = ?", brands, entity.ApprovalStatePublished).
		Scopes(entity.AssetRightsActiveSQL("", assetDate()), entity.AssetAgentDeliverySQL("", false))
}

func readPublicKit(c *gin.Context) (*publicKitBrand, []publicKitAsset) {
	c.Header("Cache-Control", "no-store")
	slug := txt.Slug(c.Param("slug"))
	db := entity.Db().WithContext(c.Request.Context())
	var b publicKitBrand
	if slug == "" || db.Model(&entity.Brand{}).
		Select("brand_uid, brand_name, brand_slug, brand_description, primary_color, secondary_color").
		Where("brand_slug = ? AND public_kit = ?", slug, true).Take(&b).Error != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Brand not found"})
		return nil, nil
	}
	assets := make([]publicKitAsset, 0)
	if err := publicKitAssets(db).Where("brand_id = ?", b.BrandUID).Order("asset_uid").Limit(50).Find(&assets).Error; err != nil {
		AbortUnexpectedError(c)
		return nil, nil
	}
	return &b, assets
}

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
		brand, assets := readPublicKit(c)
		if brand == nil {
			return
		}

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
		brand, assets := readPublicKit(c)
		if brand == nil {
			return
		}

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
		c.Header("Cache-Control", "no-store")
		uid := c.Param("uid")
		db := entity.Db().WithContext(c.Request.Context())
		var asset publicKitAsset
		if publicKitAssets(db).Where("asset_uid = ?", uid).Take(&asset).Error != nil {
			c.JSON(http.StatusNotFound, gin.H{
				"error": "Asset not found or not published",
			})
			return
		}

		renditions := make([]publicKitRendition, 0)
		if err := db.Model(&entity.AssetRendition{}).
			Select("rendition_uid, preset, mime_type, file_size, width, height, watermark_applied").
			Where("asset_id = ? AND (version_id IS NULL OR version_id = '')", uid).
			Order("rendition_uid").Limit(50).Find(&renditions).Error; err != nil {
			AbortUnexpectedError(c)
			return
		}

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
func filterAssetsByType(assets []publicKitAsset, assetType entity.AssetType) []publicKitAsset {
	filtered := make([]publicKitAsset, 0)
	for _, asset := range assets {
		if asset.AssetType == assetType {
			filtered = append(filtered, asset)
		}
	}
	return filtered
}
