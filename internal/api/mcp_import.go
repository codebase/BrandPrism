package api

import (
	"context"
	"errors"
	"path"
	"strings"

	"gorm.io/gorm"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/mcp"
	"github.com/photoprism/photoprism/pkg/clean"
)

// Roll back the entire write (including hosted storage reservations) on a match.
var errImportDuplicate = errors.New("matching managed import")

// validImportPath accepts display metadata only. No client path reaches blob storage.
func validImportPath(in mcp.AgentSubmission) bool {
	if in.ImportPath == "" {
		return !strings.EqualFold(path.Ext(in.FileName), ".zip")
	}
	if in.UID != "" || in.ReviewBatch != "" || len(in.Sources) > 0 ||
		len(in.ImportPath) > 1024 || strings.Count(in.ImportPath, "/") > 32 || path.Base(in.ImportPath) != in.FileName {
		return false
	}
	if folder := path.Dir(in.ImportPath); folder != "." && !validAssetFolder(folder) {
		return false
	}
	for _, name := range strings.Split(in.ImportPath, "/") {
		if name == "" || strings.HasPrefix(name, ".") || !clean.PortableName(name) ||
			len(name) > 255 || strings.TrimSpace(name) != name || strings.ContainsAny(name, "\\:") {
			return false
		}
	}
	return true
}

// validStoredArchive inspects the immutable staged ZIP without extracting it.
// saveAssetBlob has already enforced the library's archive and extension policy.
func validStoredArchive(ctx context.Context, v *entity.AssetVersion) bool {
	file, err := assetBlobContext(ctx, v)
	if err != nil {
		return false
	}
	defer file.Close()
	return validAgentArchive(file, v.FileSize)
}

// matchingImport runs after hashing every supplied byte, under the brand lock.
// Do not reveal another agent's drafts, hidden assets or files outside the assignment.
func matchingImport(tx *gorm.DB, s *entity.Session, p *entity.AgentPolicy, a *entity.Asset) (mcp.AgentReceipt, error) {
	var receipt mcp.AgentReceipt
	if !assetGrant(s, acl.ActionView) || !s.SeesAnyDetail(acl.ResourceAssets) {
		return receipt, errAssetDenied
	}
	own := entity.CurrentAgentSubmissions(tx, p.BrandUID, assetDate()).
		Select("a.asset_uid").
		Where("a.file_hash = ? AND a.created_by = ? AND p.client_uid = ? AND g.grant_uid = ?", a.FileHash, s.UserUID, p.ClientUID, s.AuthID).
		Where("a.approval_state = ?", entity.ApprovalStateReview)
	var prior entity.Asset
	err := tx.Model(&entity.Asset{}).
		Select("asset_uid, version_uid, version, approval_state").
		Where("brand_id = ? AND campaign_id = ? AND file_hash = ? AND file_size = ? AND version > 0", p.BrandUID, a.CampaignID, a.FileHash, a.FileSize).
		Scopes(entity.AssetRightsActiveSQL("", assetDate()), entity.AssetAgentDeliverySQL("", true)).
		Where("(approval_state IN ? OR asset_uid IN (?))", []entity.ApprovalState{entity.ApprovalStateApproved, entity.ApprovalStatePublished}, own).
		Order("id ASC").Take(&prior).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return receipt, nil
	}
	if err != nil {
		return receipt, err
	}
	return mcp.AgentReceipt{UID: prior.AssetUID, VersionUID: prior.VersionUID, Version: prior.Version, State: string(prior.ApprovalState), Duplicate: true}, nil
}
