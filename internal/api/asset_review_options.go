package api

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// Comparison is a reviewer action. An ordinary library reader may see the
// approved image without learning that it was submitted alongside other work.
func reviewAccess(s *entity.Session) bool {
	return (assetManager(s) || assetGrant(s, acl.ActionApprove)) &&
		assetGrant(s, acl.ActionSearch) && assetGrant(s, acl.ActionView) && assetGrant(s, acl.ActionDownload)
}

func reviewCandidate(item *assetResponse) bool {
	return item.CanDownload && item.AssetType == entity.AssetTypeImage && item.BrandID != "" &&
		item.VersionUID != "" && (item.MimeType == "image/webp" || item.MimeType == "image/jpeg" || item.MimeType == "image/png")
}

// The relationship applies only to the submitted revision in its original
// brand and campaign. A restore creates a new revision outside the batch.
func reviewMatch(item *assetResponse, v *entity.AssetVersion) bool {
	return reviewCandidate(item) && v.AIGenerated && v.ReviewBatchKey != nil && len(*v.ReviewBatchKey) == 64 &&
		v.ReviewOption >= 1 && v.ReviewOption <= 4 && v.AssetID == item.AssetUID &&
		v.VersionUID == item.VersionUID && v.VersionNumber == item.Version && v.FileHash == item.FileHash &&
		v.FileSize == item.FileSize && v.MimeType == item.MimeType && v.CreatedBy == item.CreatedBy &&
		item.BrandID == v.ReviewBrandID && item.CampaignID == v.ReviewCampaignID
}

// Neither the server grouping key nor an ordinal is part of a file response.
func reviewVersions(db *gorm.DB) *gorm.DB {
	return db.Model(&entity.AssetVersion{}).
		Select("asset_id, version_uid, version_number, file_hash, file_size, mime_type, created_by, ai_generated, review_batch_key, review_option, review_brand_id, review_campaign_id").
		Where("review_batch_key IS NOT NULL AND review_option BETWEEN 1 AND 4")
}

// Resolve eligibility for an entire page without fetching prompts or histories.
func markReviewOptions(db *gorm.DB, s *entity.Session, items []assetResponse) error {
	if !reviewAccess(s) {
		return nil
	}
	byVersion := make(map[string]*assetResponse)
	ids := make([]string, 0, len(items))
	for i := range items {
		if reviewCandidate(&items[i]) {
			byVersion[items[i].VersionUID] = &items[i]
			ids = append(ids, items[i].VersionUID)
		}
	}
	// Keep the number of bound parameters below SQLite's legacy limit.
	for len(ids) > 0 {
		n := min(500, len(ids))
		var versions []entity.AssetVersion
		if err := reviewVersions(db).Where("version_uid IN ?", ids[:n]).Find(&versions).Error; err != nil {
			return err
		}
		for i := range versions {
			v := &versions[i]
			if item := byVersion[v.VersionUID]; item != nil {
				item.CanCompare = reviewMatch(item, v)
			}
		}
		ids = ids[n:]
	}
	return nil
}

// Authorize a concrete current file first. A client cannot look up a batch by
// key. Recheck the anchor with its siblings, including per-file expiry and grants.
func reviewOptions(db *gorm.DB, s *entity.Session, uid, version string) ([]assetResponse, error) {
	if !reviewAccess(s) {
		return nil, errAssetDenied
	}
	var anchor entity.Asset
	if err := visibleAssets(db, s).Where("asset_uid = ? AND version_uid = ?", uid, version).Take(&anchor).Error; err != nil {
		return nil, err
	}
	first := describeAsset(anchor, s)
	if !reviewCandidate(&first) {
		return nil, gorm.ErrRecordNotFound
	}
	var current entity.AssetVersion
	if err := reviewVersions(db).Where("asset_id = ? AND version_uid = ?", uid, version).Take(&current).Error; err != nil {
		return nil, err
	}
	if !reviewMatch(&first, &current) {
		return nil, gorm.ErrRecordNotFound
	}
	var versions []entity.AssetVersion
	if err := reviewVersions(db).Where("review_batch_key = ?", *current.ReviewBatchKey).Order("review_option").Limit(4).Find(&versions).Error; err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(versions))
	for _, v := range versions {
		ids = append(ids, v.VersionUID)
	}
	var assets []entity.Asset
	if err := visibleAssets(db, s).Where("brand_id = ? AND campaign_id = ? AND created_by = ? AND version_uid IN ?",
		anchor.BrandID, anchor.CampaignID, anchor.CreatedBy, ids).Find(&assets).Error; err != nil {
		return nil, err
	}
	result := make([]assetResponse, 0, len(assets))
	found := false
	for i := range versions {
		v := &versions[i]
		for _, a := range assets {
			if a.VersionUID != v.VersionUID {
				continue
			}
			item := describeAsset(a, s)
			if !reviewMatch(&item, v) {
				continue
			}
			item.CanCompare = true
			result = append(result, item)
			if a.AssetUID == uid && a.VersionUID == version {
				found = true
			}
		}
	}
	if !found {
		return nil, gorm.ErrRecordNotFound
	}
	return result, nil
}

func searchReviewOptions(c *gin.Context, s *entity.Session, count, offset int) {
	uid, version := c.Query("options_for"), c.Query("options_version")
	if !rnd.IsUID(uid, entity.AssetUID) || !rnd.IsUID(version, entity.AssetVersionUID) {
		assetError(c, errAssetInput)
		return
	}
	for key, values := range c.Request.URL.Query() {
		switch key {
		case "options_for", "options_version", "count", "offset":
			if len(values) == 1 {
				continue
			}
		}
		assetError(c, errAssetInput)
		return
	}
	rows, err := reviewOptions(entity.Db().WithContext(c.Request.Context()), s, uid, version)
	if err != nil {
		assetError(c, err)
		return
	}
	rows = rows[min(offset, len(rows)):]
	c.JSON(http.StatusOK, rows[:min(count, len(rows))])
}
