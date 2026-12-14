package api

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"slices"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/mcp"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/pkg/clean"
)

// An edit to terms can leave the content revision unchanged. Remember a
// fingerprint so reviewers can see that the basis of use has changed without
// retaining a second copy of private rights text.
func sourceTerms(a *entity.Asset) string {
	data, _ := json.Marshal([]string{a.License, a.RightsOwner, a.CreditLine, a.Delivery, a.StartsAt, a.ExpiresAt})
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func approvedSource(a *entity.Asset, day string) bool {
	return (a.ApprovalState == entity.ApprovalStateApproved || a.ApprovalState == entity.ApprovalStatePublished) &&
		a.AgentAccessAllowed(day, true) && a.Version > 0 && a.FileSize > 0 && len(a.FileHash) == 64 && clean.PortableName(a.FileName)
}

// Check after the final byte, under the same transaction and policy, grant
// and client locks as the submission. A reference is a declaration by the
// agent. Eligibility does not establish that it used those bytes.
func recordSubmissionSources(tx *gorm.DB, s *entity.Session, policy *entity.AgentPolicy, versionUID string, sources []mcp.AgentSource) error {
	settings := get.Config().Settings()
	if !policy.Download || !settings.DownloadEnabled() || !settings.Download.Originals ||
		!assetGrant(s, acl.ActionDownload) || !s.SeesAnyDetail(acl.ResourceAssets) {
		return errAssetDenied
	}
	ids := make([]string, len(sources))
	for i, source := range sources {
		ids[i] = source.UID
	}
	var rows []entity.Asset
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Joins("JOIN brands b ON b.brand_uid = assets.brand_id AND b.deleted_at IS NULL").
		Joins("JOIN asset_versions v ON v.asset_id = assets.asset_uid AND v.version_uid = assets.version_uid AND v.version_number = assets.version").
		Where("assets.asset_uid IN ? AND assets.brand_id = ?", ids, policy.BrandUID).
		Where("assets.file_size = v.file_size AND assets.file_hash = v.file_hash AND assets.file_name = v.file_name").
		Order("assets.asset_uid").Find(&rows).Error
	if err != nil || len(rows) != len(sources) {
		return errAssetDenied
	}
	day := assetDate()
	eligible := make(map[string]*entity.Asset, len(rows))
	for i := range rows {
		if approvedSource(&rows[i], day) {
			eligible[rows[i].AssetUID] = &rows[i]
		}
	}
	pins := make([]entity.AssetVersionSource, 0, len(sources))
	for i, source := range sources {
		a := eligible[source.UID]
		if a == nil || a.VersionUID != source.VersionUID {
			return errAssetDenied
		}
		pins = append(pins, entity.AssetVersionSource{
			VersionUID: versionUID, BrandUID: policy.BrandUID, Position: i,
			SourceAssetUID: a.AssetUID, SourceVersionUID: a.VersionUID,
			SourceVersion: a.Version, TermsHash: sourceTerms(a),
		})
	}
	return tx.Create(&pins).Error
}

// Called only for team reviewers. Resolve all inputs for the visible
// history in bulk, reapplying the viewer's own access rules on every read.
func describeSubmissionSources(db *gorm.DB, s *entity.Session, item *assetResponse) error {
	versions := make(map[string]*entity.AssetVersion)
	for i := range item.Versions {
		v := &item.Versions[i]
		if v.SubmittedByAgent != "" {
			versions[v.VersionUID] = v
		}
	}
	if item.Submission == nil && len(versions) == 0 {
		return nil
	}
	var pins []entity.AssetVersionSource
	q := db.Table("asset_version_sources AS src").Select("src.*").
		Joins("JOIN asset_versions v ON v.version_uid = src.version_uid").
		Where("v.asset_id = ? AND src.brand_uid = ?", item.AssetUID, item.BrandID)
	if len(versions) == 0 {
		q = q.Where("src.version_uid = ?", item.VersionUID)
	}
	if err := q.Order("src.version_uid, src.position").Find(&pins).Error; err != nil {
		return err
	}
	if len(pins) == 0 {
		return nil
	}
	ids := make([]string, len(pins))
	for i := range pins {
		ids[i] = pins[i].SourceAssetUID
	}
	slices.Sort(ids)
	visible := make(map[string]*entity.Asset)
	for batch := range slices.Chunk(slices.Compact(ids), 500) {
		var assets []entity.Asset
		err := visibleAssets(db, s).Where("asset_uid IN ? AND brand_id = ?", batch, item.BrandID).
			Where("EXISTS (SELECT 1 FROM asset_versions v WHERE v.asset_id = assets.asset_uid AND v.version_uid = assets.version_uid AND v.version_number = assets.version AND v.file_hash = assets.file_hash AND v.file_size = assets.file_size AND v.file_name = assets.file_name)").
			Find(&assets).Error
		if err != nil {
			return err
		}
		for i := range assets {
			visible[assets[i].AssetUID] = &assets[i]
		}
	}
	day := assetDate()
	for _, pin := range pins {
		info := entity.AssetSourceInfo{Status: "unavailable"}
		if a := visible[pin.SourceAssetUID]; a != nil {
			exact := pin.SourceVersionUID == a.VersionUID && pin.SourceVersion == a.Version
			if exact || assetHistoryAllowed(s, a) {
				info = entity.AssetSourceInfo{Status: "changed", UID: a.AssetUID, Title: a.AssetTitle, Version: pin.SourceVersion, VersionUID: pin.SourceVersionUID}
				if info.Title == "" {
					info.Title = a.FileName
				}
				if exact && approvedSource(a, day) && sourceTerms(a) == pin.TermsHash {
					info.Status, info.Attribution = "approved", a.CreditLine
				}
			}
		}
		if v := versions[pin.VersionUID]; v != nil {
			v.Sources = append(v.Sources, info)
		} else if item.Submission != nil && pin.VersionUID == item.VersionUID {
			item.Submission.Sources = append(item.Submission.Sources, info)
		}
	}
	return nil
}
