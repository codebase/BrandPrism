package api

import (
	"gorm.io/gorm"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
)

// assetSubmission describes origin, independently of permission to share feedback.
// A human restore of the same bytes has a different revision and no submission.
type assetSubmission struct {
	Agent   string
	AIModel string                   `json:"AIModel,omitempty"`
	Sources []entity.AssetSourceInfo `json:"Sources,omitempty"`
}

// Resolve all visible revisions in one query. Disabled agents remain accountable
// for their uploads, but lose their grants and cannot receive review notes.
func describeSubmissions(db *gorm.DB, s *entity.Session, item *assetResponse) error {
	if item.BrandID == "" || !assetTeamSession(s) || (!assetManager(s) && !assetGrant(s, acl.ActionApprove)) {
		return nil
	}
	var rows []struct {
		VersionUID    string `gorm:"column:version_uid"`
		VersionNumber int
		ClientName    string
		AIModel       string
		AIGenerated   bool
	}
	q := db.Table("asset_versions AS v").
		Select("v.version_uid, v.version_number, c.client_name, v.ai_generated, v.ai_model").
		Joins("JOIN agent_activities AS act ON act.version_uid = v.version_uid AND act.asset_uid = v.asset_id").
		Joins("JOIN agent_policies AS p ON p.client_uid = act.client_uid AND p.brand_uid = ?", item.BrandID).
		Joins("JOIN brands AS b ON b.brand_uid = p.brand_uid AND b.deleted_at IS NULL").
		Joins("JOIN auth_clients AS c ON c.client_uid = p.client_uid AND c.managed_agent = ? AND c.deleted_at IS NULL", true).
		Where("v.asset_id = ? AND v.created_by = ? AND act.outcome = ?", item.AssetUID, item.CreatedBy, "allowed").
		Where("act.action IN ?", []string{"upload_asset", "create_asset_version"})
	if len(item.Versions) == 0 {
		q = q.Where("v.version_uid = ?", item.VersionUID)
	}
	if err := q.Find(&rows).Error; err != nil {
		return err
	}
	byVersion := make(map[string]string, len(rows))
	for _, row := range rows {
		byVersion[row.VersionUID] = row.ClientName
		if row.VersionUID == item.VersionUID && row.VersionNumber == item.Version {
			item.Submission = &assetSubmission{Agent: row.ClientName}
			if row.AIGenerated {
				item.Submission.AIModel = row.AIModel
			}
		}
	}
	for i := range item.Versions {
		item.Versions[i].SubmittedByAgent = byVersion[item.Versions[i].VersionUID]
	}
	return describeSubmissionSources(db, s, item)
}
