package api

import (
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/http/scheme"
	"github.com/photoprism/photoprism/pkg/rnd"
	"github.com/photoprism/photoprism/pkg/txt"
)

var kitColor = regexp.MustCompile(`^#[a-fA-F0-9]{6}$`)

// Private kits have no publishing, owner or storage fields in their REST representation.
type savedBrand struct {
	UID, Name, Slug                     string
	PrimaryColor, SecondaryColor        string
	LogoAssetID, Typography, Guidelines string
	Palette                             []entity.BrandColor
	LogoVariants                        []entity.BrandLogo
	Revision                            uint
	Campaigns                           []entity.Campaign
}

type brandChanges struct {
	Name, PrimaryColor, SecondaryColor  *string
	LogoAssetID, Typography, Guidelines *string
	Palette                             *[]entity.BrandColor
	LogoVariants                        *[]entity.BrandLogo
	Revision                            *uint
}

type campaignChanges struct{ Name string }

// Brands registers the signed-in team's brand and campaign editor. Applications
// must use the independently scoped MCP handlers to read selected identities.
func Brands(router *gin.RouterGroup) {
	group := router.Group("/brands", func(c *gin.Context) {
		c.Header(header.CacheControl, header.CacheControlNoStore)
		conf := get.Config()
		if conf.Public() || conf.Portal() {
			AbortForbidden(c)
			return
		}
		if c.Request.Method != http.MethodGet {
			fetch := c.Request.Header.Values(header.FetchSite)
			origins := c.Request.Header.Values(header.Origin)
			if conf.ReadOnly() || c.ContentType() != "application/json" ||
				len(fetch) > 1 || len(fetch) == 1 && !strings.EqualFold(fetch[0], "same-origin") ||
				len(origins) > 1 || len(origins) == 1 && !strings.EqualFold(origins[0]+"/", scheme.OriginURL(conf.SiteUrl())) {
				AbortForbidden(c)
				return
			}
		}
		c.Next()
	})
	group.GET("", listSavedBrands)
	group.GET("/:uid", getSavedBrand)
	group.POST("", createSavedBrand)
	group.PUT("/:uid", updateSavedBrand)
	group.POST("/:uid/campaigns", createBrandCampaign)
	group.GET("/:uid/campaigns/:campaign", getBrandCampaign)
	group.PUT("/:uid/campaigns/:campaign", updateBrandCampaign)
}

func brandEditorSession(c *gin.Context, action acl.Permission) *entity.Session {
	s := Auth(c, acl.ResourceBrands, action)
	if s.Abort(c) {
		return nil
	}
	// Contributors always have a personal path for indexed photos. They can
	// read shared identities while working with the team's managed assets.
	if !s.IsRegistered() || s.HasScope() || s.HasClient() || s.IsApplication() || s.IsOAuthApp() || s.IsClient() ||
		s.GetUser() == nil || (s.GetUser().GetBasePath() != "" && s.GetUserRole() != acl.RoleContributor) || !s.Grants(acl.ResourceCampaigns, acl.ActionView) ||
		!assetGrant(s, acl.ActionSearch) || (action != acl.ActionView && (!s.GetUser().IsAdmin() || !featureEdit.Enabled())) {
		AbortForbidden(c)
		return nil
	}
	return s
}

// validateAssetRelations recognizes canonical identifiers while retaining
// legacy free-text brand and campaign labels on existing files.
func validateAssetRelations(tx *gorm.DB, a *entity.Asset) error {
	if rnd.IsUID(a.BrandID, entity.BrandUID) {
		var count int64
		if err := tx.Model(&entity.Brand{}).Where("brand_uid = ?", a.BrandID).Count(&count).Error; err != nil {
			return err
		}
		if count != 1 {
			return errAssetInput
		}
	}
	if rnd.IsUID(a.CampaignID, entity.CampaignUID) {
		var count int64
		if err := tx.Model(&entity.Campaign{}).Where("campaign_uid = ? AND brand_id = ?", a.CampaignID, a.BrandID).Count(&count).Error; err != nil {
			return err
		}
		if count != 1 {
			return errAssetInput
		}
	}
	return nil
}

// The picker, the official mark and named variants all require the same
// current revision. An asset with a missing version cannot supply a logo.
func kitLogos(db *gorm.DB) *gorm.DB {
	return db.Model(&entity.Asset{}).
		Where("EXISTS (SELECT 1 FROM asset_versions AS av WHERE av.asset_id = assets.asset_uid AND av.version_uid = assets.version_uid AND av.version_number = assets.version)").
		Where("version > 0 AND approval_state IN ?", []entity.ApprovalState{entity.ApprovalStateApproved, entity.ApprovalStatePublished}).
		Where("asset_type IN ?", []entity.AssetType{entity.AssetTypeImage, entity.AssetTypeVector}).
		Where("(expires_at = '' OR expires_at >= ?)", assetDate())
}

// A replacement can put a logo back in review or change its brand. Never
// disclose that revision through the saved kit until it is approved again.
func describeBrands(db *gorm.DB, rows []entity.Brand) ([]savedBrand, error) {
	result := make([]savedBrand, len(rows))
	if len(rows) == 0 {
		return result, nil
	}
	ids := make([]string, 0, len(rows))
	logos := make([]string, 0, len(rows))
	index := make(map[string]int, len(rows))
	for i, b := range rows {
		ids = append(ids, b.BrandUID)
		index[b.BrandUID] = i
		if b.LogoAssetID != "" {
			logos = append(logos, b.LogoAssetID)
		}
		result[i] = savedBrand{
			UID: b.BrandUID, Name: b.BrandName, Slug: b.BrandSlug,
			PrimaryColor: b.PrimaryColor, SecondaryColor: b.SecondaryColor,
			Typography: b.Typography, Guidelines: b.Guidelines, Revision: b.Revision,
			Campaigns: []entity.Campaign{}, Palette: append([]entity.BrandColor{}, b.Palette...), LogoVariants: []entity.BrandLogo{},
		}
	}
	if err := attachKitVariants(db, rows, result); err != nil {
		return nil, err
	}
	if len(logos) > 0 {
		var assets []entity.Asset
		if err := kitLogos(db).Select("asset_uid, brand_id").Where("asset_uid IN ?", logos).Find(&assets).Error; err != nil {
			return nil, err
		}
		for _, a := range assets {
			if i, ok := index[a.BrandID]; ok && rows[i].LogoAssetID == a.AssetUID {
				result[i].LogoAssetID = a.AssetUID
			}
		}
	}
	var campaigns []entity.Campaign
	if err := db.Select("campaign_uid, brand_id, campaign_name, revision").Where("brand_id IN ?", ids).Order("campaign_name, campaign_uid").Find(&campaigns).Error; err != nil {
		return nil, err
	}
	for _, campaign := range campaigns {
		i := index[campaign.BrandID]
		result[i].Campaigns = append(result[i].Campaigns, campaign)
	}
	return result, nil
}

// @Summary List private brand kits with campaigns
// @Tags Brands
// @Param count query int false "Maximum results (1-1000)" default(100)
// @Param offset query int false "Offset (>=0)" default(0)
// @Success 200 {array} savedBrand
// @Router /api/v1/brands [get]
func listSavedBrands(c *gin.Context) {
	if brandEditorSession(c, acl.ActionView) == nil {
		return
	}
	count, e1 := strconv.Atoi(c.DefaultQuery("count", "100"))
	offset, e2 := strconv.Atoi(c.DefaultQuery("offset", "0"))
	if e1 != nil || e2 != nil || count < 1 || count > 1000 || offset < 0 {
		assetError(c, errAssetInput)
		return
	}
	db := entity.Db().WithContext(c.Request.Context())
	var brands []entity.Brand
	if err := db.Order("brand_name, brand_uid").Limit(count).Offset(offset).Find(&brands).Error; err != nil {
		assetError(c, err)
		return
	}
	list, err := describeBrands(db, brands)
	if err != nil {
		assetError(c, err)
		return
	}
	c.JSON(http.StatusOK, list)
}

func respondBrand(c *gin.Context, b *entity.Brand, status int) {
	list, err := describeBrands(entity.Db().WithContext(c.Request.Context()), []entity.Brand{*b})
	if err != nil {
		assetError(c, err)
		return
	}
	c.JSON(status, list[0])
}

// @Summary Read a private brand kit
// @Tags Brands
// @Param uid path string true "Brand UID"
// @Success 200 {object} savedBrand
// @Router /api/v1/brands/{uid} [get]
func getSavedBrand(c *gin.Context) {
	if brandEditorSession(c, acl.ActionView) == nil {
		return
	}
	var brand entity.Brand
	if err := entity.Db().Where("brand_uid = ?", c.Param("uid")).First(&brand).Error; err != nil {
		assetError(c, err)
		return
	}
	respondBrand(c, &brand, http.StatusOK)
}

func (fields brandChanges) apply(tx *gorm.DB, b *entity.Brand) error {
	if fields.Revision != nil && *fields.Revision != b.Revision {
		return errAssetConflict
	}
	for _, f := range []struct {
		src   *string
		dst   *string
		limit int
	}{
		{fields.Name, &b.BrandName, 160},
		{fields.Typography, &b.Typography, 2048},
		{fields.Guidelines, &b.Guidelines, 16384},
		{fields.LogoAssetID, &b.LogoAssetID, 42},
	} {
		if f.src == nil {
			continue
		}
		v := strings.TrimSpace(*f.src)
		if len(v) > f.limit || strings.ContainsRune(v, 0) {
			return errAssetInput
		}
		*f.dst = v
	}
	if b.BrandName == "" || b.BrandName == "-" || strings.ContainsAny(b.BrandName, "\n\r") {
		return errAssetInput
	}
	if fields.Name != nil && !b.PublicKit {
		b.BrandSlug = txt.SlugUnique(b.BrandName)
		var found int64
		if err := tx.Unscoped().Model(&entity.Brand{}).Where("brand_slug = ? AND brand_uid <> ?", b.BrandSlug, b.BrandUID).Count(&found).Error; err != nil {
			return err
		}
		if found > 0 {
			return errAssetConflict
		}
	}
	for _, f := range []struct {
		src *string
		dst *string
	}{
		{fields.PrimaryColor, &b.PrimaryColor},
		{fields.SecondaryColor, &b.SecondaryColor},
	} {
		if f.src == nil {
			continue
		}
		v := strings.TrimSpace(*f.src)
		if v != "" && !kitColor.MatchString(v) {
			return errAssetInput
		}
		*f.dst = strings.ToUpper(v)
	}
	if err := fields.applyIdentity(tx, b); err != nil {
		return err
	}
	if fields.LogoAssetID != nil && b.LogoAssetID != "" {
		if !rnd.IsUID(b.LogoAssetID, entity.AssetUID) {
			return errAssetInput
		}
		var a entity.Asset
		err := kitLogos(tx).Clauses(clause.Locking{Strength: "UPDATE"}).Where("asset_uid = ? AND brand_id = ?", b.LogoAssetID, b.BrandUID).First(&a).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return errAssetInput
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// @Summary Create a private brand kit
// @Tags Brands
// @Param brand body brandChanges true "Brand fields"
// @Success 201 {object} savedBrand
// @Router /api/v1/brands [post]
func createSavedBrand(c *gin.Context) {
	s := brandEditorSession(c, acl.ActionCreate)
	if s == nil {
		return
	}
	var fields brandChanges
	if readAssetJSON(c, &fields) != nil || fields.Revision != nil {
		assetError(c, errAssetInput)
		return
	}
	b := entity.NewBrand("", "")
	b.CreatedBy, b.UpdatedBy = s.UserUID, s.UserUID
	err := entity.Db().WithContext(c.Request.Context()).Transaction(func(tx *gorm.DB) error {
		if err := fields.apply(tx, b); err != nil {
			return err
		}
		return tx.Create(b).Error
	})
	if err != nil {
		assetError(c, err)
		return
	}
	respondBrand(c, b, http.StatusCreated)
}

// @Summary Edit a private brand kit
// @Tags Brands
// @Param uid path string true "Brand UID"
// @Param brand body brandChanges true "Brand fields and optional revision"
// @Success 200 {object} savedBrand
// @Router /api/v1/brands/{uid} [put]
func updateSavedBrand(c *gin.Context) {
	s := brandEditorSession(c, acl.ActionUpdate)
	if s == nil {
		return
	}
	var fields brandChanges
	if readAssetJSON(c, &fields) != nil || fields == (brandChanges{}) ||
		(fields.Palette != nil || fields.LogoVariants != nil) && fields.Revision == nil {
		assetError(c, errAssetInput)
		return
	}
	var b entity.Brand
	err := entity.Db().WithContext(c.Request.Context()).Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("brand_uid = ?", c.Param("uid")).First(&b).Error; err != nil {
			return err
		}
		if err := fields.apply(tx, &b); err != nil {
			return err
		}
		b.UpdatedBy = s.UserUID
		b.Revision++
		return tx.Save(&b).Error
	})
	if err != nil {
		assetError(c, err)
		return
	}
	respondBrand(c, &b, http.StatusOK)
}

// @Summary Create a campaign in a saved brand
// @Tags Brands
// @Param uid path string true "Brand UID"
// @Param campaign body campaignChanges true "Campaign name"
// @Success 201 {object} entity.Campaign
// @Router /api/v1/brands/{uid}/campaigns [post]
func createBrandCampaign(c *gin.Context) {
	s := brandEditorSession(c, acl.ActionUpdate)
	if s == nil {
		return
	}
	if !s.Grants(acl.ResourceCampaigns, acl.ActionCreate) {
		AbortForbidden(c)
		return
	}
	var in campaignChanges
	if readAssetJSON(c, &in) != nil {
		assetError(c, errAssetInput)
		return
	}
	name := strings.TrimSpace(in.Name)
	if !validCampaignName(name) {
		assetError(c, errAssetInput)
		return
	}
	campaign := entity.Campaign{CampaignName: name, BrandID: c.Param("uid"), Slug: txt.SlugUnique(name), CreatedBy: s.UserUID}
	err := entity.Db().WithContext(c.Request.Context()).Transaction(func(tx *gorm.DB) error {
		var brand entity.Brand
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("brand_uid = ?", campaign.BrandID).First(&brand).Error; err != nil {
			return err
		}
		var found int64
		if err := tx.Unscoped().Model(&entity.Campaign{}).Where("brand_id = ? AND slug = ?", campaign.BrandID, campaign.Slug).Count(&found).Error; err != nil {
			return err
		}
		if found > 0 {
			return errAssetConflict
		}
		return tx.Create(&campaign).Error
	})
	if err != nil {
		assetError(c, err)
		return
	}
	c.JSON(http.StatusCreated, campaign)
}
