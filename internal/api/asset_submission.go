package api

import (
	"slices"

	"gorm.io/gorm"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
)

// assetSubmission describes origin, independently of permission to share feedback.
// A human restore of the same bytes has a different revision and no submission.
type assetSubmission struct {
	Agent     string
	AIModel   string                      `json:"AIModel,omitempty"`
	Revisions *entity.SubmissionRevisions `json:"Revisions,omitempty"`
	Sources   []entity.AssetSourceInfo    `json:"Sources,omitempty"`
}

// submissionReviewer limits attribution and revision warnings to team reviewers.
func submissionReviewer(s *entity.Session) bool {
	return assetTeamSession(s) && (assetManager(s) || assetGrant(s, acl.ActionApprove))
}

type submissionRow struct {
	AssetID                     string `gorm:"column:asset_id"`
	VersionUID                  string `gorm:"column:version_uid"`
	VersionNumber               int
	ClientName                  string
	AIModel                     string
	AIGenerated                 bool
	KitRevision, CurrentKit     uint
	KitPinned                   bool
	BriefRevision, CurrentBrief uint
}

// submissionQuery matches an immutable receipt and its original brand. A moved
// or archived campaign cannot supply a matching revision, even for the same number.
func submissionQuery(db *gorm.DB) *gorm.DB {
	return db.Table("asset_versions AS v").
		Select("v.asset_id, v.version_uid, v.version_number, c.client_name, v.ai_generated, v.ai_model, v.kit_revision, v.kit_pinned, v.brief_revision, b.revision AS current_kit, COALESCE(cp.revision, 0) AS current_brief").
		Joins("JOIN assets AS a ON a.asset_uid = v.asset_id AND a.created_by = v.created_by AND a.deleted_at IS NULL").
		Joins("JOIN agent_activities AS act ON act.version_uid = v.version_uid AND act.asset_uid = v.asset_id").
		Joins("JOIN agent_policies AS p ON p.client_uid = act.client_uid AND p.brand_uid = a.brand_id").
		Joins("JOIN brands AS b ON b.brand_uid = p.brand_uid AND b.deleted_at IS NULL").
		Joins("JOIN auth_clients AS c ON c.client_uid = p.client_uid AND c.managed_agent = ? AND c.deleted_at IS NULL", true).
		Joins("LEFT JOIN campaigns AS cp ON cp.campaign_uid = v.brief_campaign_id AND cp.campaign_uid = a.campaign_id AND cp.brand_id = a.brand_id AND cp.deleted_at IS NULL").
		Where("act.outcome = ? AND act.action IN ?", "allowed", []string{"upload_asset", "create_asset_version"})
}

// revisions leaves legacy uploads unmarked. Only a verified pin identifies a brief.
func (row submissionRow) revisions() *entity.SubmissionRevisions {
	if row.KitRevision == 0 {
		return nil
	}
	out := &entity.SubmissionRevisions{
		KitRevision: row.KitRevision, KitPinned: row.KitPinned, KitChanged: row.KitRevision != row.CurrentKit,
	}
	if row.BriefRevision > 0 {
		out.BriefRevision, out.BriefChanged = row.BriefRevision, row.BriefRevision != row.CurrentBrief
	}
	return out
}

// markChangedSubmissions checks the current page in bounded queries. Only the
// warning is included in a listing, leaving attribution and numbers in details.
func markChangedSubmissions(db *gorm.DB, s *entity.Session, items []assetResponse) error {
	if !submissionReviewer(s) {
		return nil
	}
	byVersion := make(map[string]*assetResponse, len(items))
	ids := make([]string, 0, len(items))
	for i := range items {
		if items[i].BrandID != "" && items[i].VersionUID != "" {
			byVersion[items[i].VersionUID] = &items[i]
			ids = append(ids, items[i].VersionUID)
		}
	}
	for batch := range slices.Chunk(ids, 500) {
		var rows []submissionRow
		if err := submissionQuery(db).Where("v.version_uid IN ? AND v.kit_revision > 0 AND v.version_uid = a.version_uid AND v.version_number = a.version", batch).Find(&rows).Error; err != nil {
			return err
		}
		for _, row := range rows {
			if item := byVersion[row.VersionUID]; item != nil && item.AssetUID == row.AssetID && item.Version == row.VersionNumber {
				revisions := row.revisions()
				item.ReferencesChanged = revisions.KitChanged || revisions.BriefChanged
			}
		}
	}
	return nil
}

// describeSubmissions resolves all visible revisions, including disabled agents.
func describeSubmissions(db *gorm.DB, s *entity.Session, item *assetResponse) error {
	if item.BrandID == "" || !submissionReviewer(s) {
		return nil
	}
	var rows []submissionRow
	q := submissionQuery(db).Where("v.asset_id = ? AND v.created_by = ? AND p.brand_uid = ?", item.AssetUID, item.CreatedBy, item.BrandID)
	if len(item.Versions) == 0 {
		q = q.Where("v.version_uid = ?", item.VersionUID)
	}
	if err := q.Find(&rows).Error; err != nil {
		return err
	}
	byVersion := make(map[string]*entity.AssetVersion, len(item.Versions))
	for i := range item.Versions {
		byVersion[item.Versions[i].VersionUID] = &item.Versions[i]
	}
	for _, row := range rows {
		revisions := row.revisions()
		if v := byVersion[row.VersionUID]; v != nil && row.VersionNumber == v.VersionNumber {
			v.SubmittedByAgent, v.Revisions = row.ClientName, revisions
		}
		if row.VersionUID == item.VersionUID && row.VersionNumber == item.Version {
			item.Submission = &assetSubmission{Agent: row.ClientName, Revisions: revisions}
			item.ReferencesChanged = revisions != nil && (revisions.KitChanged || revisions.BriefChanged)
			if row.AIGenerated {
				item.Submission.AIModel = row.AIModel
			}
		}
	}
	return describeSubmissionSources(db, s, item)
}
