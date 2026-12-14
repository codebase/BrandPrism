package api

import (
	"net/http"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/pkg/rnd"
	"github.com/photoprism/photoprism/pkg/txt"
)

// The campaign name is descriptive. Files and permalinks retain the stable UID.
type campaignDetail struct {
	UID, BrandID, Name string
	Revision           uint
	Brief, DueDate     string
	ShareBrief         bool
	Counts             campaignCounts
}

type campaignCounts struct {
	Total, Draft, InReview, Approved, Rejected int64
}

// A PUT is a full replacement. Missing fields must not erase another editor's
// work or silently retain a permission to disclose newly written text.
type campaignEdit struct {
	Name           string
	Revision       uint
	Brief, DueDate *string
	ShareBrief     *bool
}

func validCampaignName(name string) bool {
	return name != "" && name != "-" && utf8.RuneCountInString(name) <= 160 && strings.IndexFunc(name, func(r rune) bool {
		return unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r) || r == '\u2028' || r == '\u2029'
	}) < 0
}

func (in *campaignEdit) validate() bool {
	in.Name = strings.TrimSpace(in.Name)
	if in.Revision == 0 || !validCampaignName(in.Name) || in.Brief == nil || in.DueDate == nil || in.ShareBrief == nil {
		return false
	}
	*in.Brief = strings.TrimSpace(strings.ReplaceAll(*in.Brief, "\r\n", "\n"))
	if *in.ShareBrief && *in.Brief == "" || utf8.RuneCountInString(*in.Brief) > 4096 ||
		strings.IndexFunc(*in.Brief, func(r rune) bool {
			return r != '\n' && r != '\t' && (unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r))
		}) >= 0 {
		return false
	}
	if *in.DueDate != "" {
		d, err := time.Parse(time.DateOnly, *in.DueDate)
		if err != nil || d.Year() < 1 {
			return false
		}
	}
	return true
}

func campaignSession(c *gin.Context, action acl.Permission) *entity.Session {
	s := brandEditorSession(c, action)
	if s == nil {
		return nil
	}
	if get.Config().Demo() || !s.Grants(acl.ResourceCampaigns, action) {
		AbortForbidden(c)
		return nil
	}
	if !rnd.IsUID(c.Param("uid"), entity.BrandUID) || !rnd.IsUID(c.Param("campaign"), entity.CampaignUID) {
		AbortEntityNotFound(c)
		return nil
	}
	return s
}

// Counts include only records the caller can see in Managed Files, including
// the same ownership, expiry, approval, deletion and version rules.
func respondCampaign(c *gin.Context, s *entity.Session, campaign *entity.Campaign) {
	out := campaignDetail{
		UID: campaign.CampaignUID, Name: campaign.CampaignName, BrandID: campaign.BrandID,
		Revision: campaign.Revision, Brief: campaign.Brief, DueDate: campaign.DueDate, ShareBrief: campaign.ShareBrief,
	}
	var groups []struct {
		ApprovalState entity.ApprovalState
		Amount        int64
	}
	if err := visibleAssets(entity.Db().WithContext(c.Request.Context()), s).
		Select("approval_state, COUNT(*) AS amount").
		Where("brand_id = ? AND campaign_id = ?", campaign.BrandID, campaign.CampaignUID).
		Group("approval_state").Scan(&groups).Error; err != nil {
		assetError(c, err)
		return
	}
	for _, g := range groups {
		out.Counts.Total += g.Amount
		switch g.ApprovalState {
		case entity.ApprovalStateDraft:
			out.Counts.Draft += g.Amount
		case entity.ApprovalStateReview:
			out.Counts.InReview += g.Amount
		case entity.ApprovalStateApproved, entity.ApprovalStatePublished:
			out.Counts.Approved += g.Amount
		case entity.ApprovalStateRejected:
			out.Counts.Rejected += g.Amount
		}
	}
	c.JSON(http.StatusOK, out)
}

// @Summary Read a saved campaign and visible file counts
// @Tags Brands
// @Param uid path string true "Brand UID"
// @Param campaign path string true "Campaign UID"
// @Success 200 {object} campaignDetail
// @Router /api/v1/brands/{uid}/campaigns/{campaign} [get]
func getBrandCampaign(c *gin.Context) {
	s := campaignSession(c, acl.ActionView)
	if s == nil {
		return
	}
	var campaign entity.Campaign
	db := entity.Db().WithContext(c.Request.Context())
	brand := db.Model(&entity.Brand{}).Select("brand_uid").Where("brand_uid = ?", c.Param("uid"))
	if err := db.Where("brand_id IN (?) AND campaign_uid = ?", brand, c.Param("campaign")).Take(&campaign).Error; err != nil {
		assetError(c, err)
		return
	}
	respondCampaign(c, s, &campaign)
}

// @Summary Rename a campaign or replace its brief, due date and agent sharing choice
// @Tags Brands
// @Param uid path string true "Brand UID"
// @Param campaign path string true "Campaign UID"
// @Param body body campaignEdit true "Current revision and all editable fields"
// @Success 200 {object} campaignDetail
// @Failure 409 "Stale campaign or duplicate name"
// @Router /api/v1/brands/{uid}/campaigns/{campaign} [put]
func updateBrandCampaign(c *gin.Context) {
	s := campaignSession(c, acl.ActionUpdate)
	if s == nil {
		return
	}
	var in campaignEdit
	if readAssetJSON(c, &in) != nil || !in.validate() {
		assetError(c, errAssetInput)
		return
	}
	var record entity.Campaign
	err := entity.Db().WithContext(c.Request.Context()).Transaction(func(tx *gorm.DB) error {
		var brand entity.Brand
		lock := clause.Locking{Strength: "UPDATE"}
		if err := tx.Clauses(lock).Select("brand_uid").Where("brand_uid = ?", c.Param("uid")).Take(&brand).Error; err != nil {
			return err
		}
		if err := tx.Clauses(lock).Where("brand_id = ? AND campaign_uid = ?", brand.BrandUID, c.Param("campaign")).Take(&record).Error; err != nil {
			return err
		}
		if record.Revision != in.Revision {
			return errAssetConflict
		}
		slug := txt.SlugUnique(in.Name)
		if slug != record.Slug {
			var existing int64
			if err := tx.Unscoped().Model(&entity.Campaign{}).Where("brand_id = ? AND slug = ? AND campaign_uid <> ?", brand.BrandUID, slug, record.CampaignUID).Count(&existing).Error; err != nil {
				return err
			}
			if existing != 0 {
				return errAssetConflict
			}
		}
		record.CampaignName, record.Slug = in.Name, slug
		record.Brief, record.DueDate, record.ShareBrief = *in.Brief, *in.DueDate, *in.ShareBrief
		record.Revision++
		result := tx.Model(&record).Where("revision = ?", in.Revision).
			Select("CampaignName", "Slug", "Brief", "DueDate", "ShareBrief", "Revision", "UpdatedAt").Updates(&record)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return errAssetConflict
		}
		return nil
	})
	if err != nil {
		assetError(c, err)
		return
	}
	respondCampaign(c, s, &record)
}
