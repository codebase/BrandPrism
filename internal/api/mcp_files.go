package api

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"io"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/gabriel-vasile/mimetype"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/mcp"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/pkg/clean"
)

// The HTTP transport uses the same immutable blob store, session permissions
// and human approval workflow as Managed Files. No URL or path is issued.
type managedAgentFiles struct{}

var errAgentFile = errors.New("file unavailable or access denied")
var errAgentSubmit = errors.New("submission unavailable, check brand, file type, access and current revision")

// Signature matching is an admission check. Files remain untrusted and still
// require human review. Never serve submitted active content inline.
func agentFileMatches(name string, header []byte, reviewOption bool) bool {
	typ := mimetype.Detect(header)
	if reviewOption && !typ.Is("image/webp") && !typ.Is("image/png") && !typ.Is("image/jpeg") {
		return false
	}
	switch ext := strings.ToLower(filepath.Ext(name)); ext {
	case ".zip":
		return !reviewOption && typ.Is("application/zip")
	case ".jpeg":
		return typ.Is("image/jpeg")
	case ".png":
		return typ.Is("image/png") || typ.Is("image/apng")
	case ".jpg", ".webp", ".gif", ".avif", ".svg", ".pdf", ".mp4", ".webm", ".mov", ".mp3", ".wav":
		return typ.Extension() == ext
	default:
		return false
	}
}

// agentDownloadVersion resolves the exact current revision against live delivery permissions.
func agentDownloadVersion(ctx context.Context, s *entity.Session, p *entity.AgentPolicy, in mcp.AgentRead) (*entity.AssetVersion, error) {
	conf := get.Config()
	if conf.Public() || conf.Portal() || conf.DisableMCP() || !conf.Settings().DownloadEnabled() || !conf.Settings().Download.Originals ||
		!s.IsOAuthApp() || !s.IsRegistered() || p == nil || p.Disabled || !p.Assets || !p.Download || !assetGrant(s, acl.ActionDownload) || in.Offset < 0 {
		return nil, errAgentFile
	}
	var v entity.AssetVersion
	db := entity.Db().WithContext(ctx)
	err := db.Table("asset_versions as v").Select("v.*").
		Joins("JOIN assets a ON a.asset_uid = v.asset_id AND a.version_uid = v.version_uid AND a.version = v.version_number").
		Joins("JOIN brands b ON b.brand_uid = a.brand_id AND b.deleted_at IS NULL").
		Joins("JOIN agent_policies p ON p.brand_uid = b.brand_uid AND p.client_uid = ? AND p.disabled = ? AND p.download = ? AND p.assets = ?", p.ClientUID, false, true, true).
		Joins("JOIN auth_clients c ON c.client_uid = p.client_uid AND c.deleted_at IS NULL AND c.managed_agent = ? AND c.auth_enabled = ?", true, true).
		Joins("JOIN auth_grants g ON g.client_id = p.client_uid AND g.user_uid = ? AND g.grant_uid = ?", s.UserUID, s.AuthID).
		Where("a.deleted_at IS NULL AND a.asset_uid = ? AND a.brand_id = ? AND v.version_uid = ?", in.UID, p.BrandUID, in.VersionUID).
		Where("a.approval_state IN ?", []entity.ApprovalState{entity.ApprovalStateApproved, entity.ApprovalStatePublished}).
		Scopes(entity.AssetRightsActiveSQL("a", assetDate()), entity.AssetAgentDeliverySQL("a", true)).
		Where("a.file_size = v.file_size AND a.file_hash = v.file_hash AND a.file_name = v.file_name").Take(&v).Error
	if err != nil || in.Offset >= v.FileSize || len(v.FileHash) != 64 || !clean.PortableName(v.FileName) {
		return nil, errAgentFile
	}
	return &v, nil
}

// Read delivers one authorized chunk of the original.
func (managedAgentFiles) Read(ctx context.Context, s *entity.Session, p *entity.AgentPolicy, in mcp.AgentRead) (mcp.AgentChunk, error) {
	var out mcp.AgentChunk
	v, err := agentDownloadVersion(ctx, s, p, in)
	if err != nil {
		return out, errAgentFile
	}
	file, err := assetBlobContext(ctx, v)
	if err != nil {
		return out, errAgentFile
	}
	defer file.Close()
	buf := make([]byte, min(v.FileSize-in.Offset, mcp.AgentChunkBytes))
	if _, err = file.ReadAt(buf, in.Offset); err != nil {
		return out, errAgentFile
	}
	out = mcp.AgentChunk{FileName: v.FileName, MimeType: v.MimeType, Size: v.FileSize, SHA256: v.FileHash, VersionUID: v.VersionUID, Data: base64.StdEncoding.EncodeToString(buf)}
	if next := in.Offset + int64(len(buf)); next < v.FileSize {
		out.Next = next
	}
	return out, nil
}

// Only the digest is persisted. The input token is scoped to a single
// authorized submitter and assignment, independently of the option number.
func agentReviewBatchKey(in mcp.AgentSubmission, grant *entity.Grant, brandUID string) string {
	fields := []string{"brandprism-review-v1", in.ReviewBatch, grant.ClientID, grant.UserUID, grant.GrantUID,
		brandUID, in.CampaignUID, strconv.FormatUint(uint64(in.ExpectedBriefRevision), 10)}
	if in.ExpectedKitRevision > 0 {
		fields = append(fields, "kit", strconv.FormatUint(uint64(in.ExpectedKitRevision), 10))
	}
	for _, source := range in.Sources {
		fields = append(fields, source.UID, source.VersionUID)
	}
	sum := sha256.Sum256([]byte(strings.Join(fields, "\x00")))
	return hex.EncodeToString(sum[:])
}

func (managedAgentFiles) Submit(ctx context.Context, s *entity.Session, p *entity.AgentPolicy, in mcp.AgentSubmission, reader io.Reader) (mcp.AgentReceipt, error) {
	var out mcp.AgentReceipt
	conf := get.Config()
	updating := in.UID != ""
	if conf.DisableMCP() || !s.IsOAuthApp() || !s.IsRegistered() || p == nil || p.Disabled || !p.Submit || !p.Assets || updating && !p.Version {
		return out, errAgentSubmit
	}
	if conf.ReadOnly() || conf.Public() || conf.Portal() || !conf.Settings().Features.Upload || !featureEdit.Enabled() ||
		!assetGrant(s, acl.ActionCreate) || updating && (!assetGrant(s, acl.ActionVersion) || conf.Settings().Features.DisableAssetVersioning) {
		return out, errAgentSubmit
	}
	// Classify the bytes independently of the supplied name. Peek preserves the
	// original stream, including the header, for the immutable blob and digest.
	buf := bufio.NewReaderSize(reader, 8192)
	header, peekErr := buf.Peek(8192)
	if (peekErr != nil && peekErr != io.EOF) || !validImportPath(in) || !in.ValidReviewBatch() || !in.ValidSources() || !agentFileMatches(in.FileName, header, in.ReviewBatch != "") {
		return out, errAgentSubmit
	}
	a := entity.NewAsset(entity.AssetTypeOther)
	a.BrandID = p.BrandUID
	a.CreatedBy = s.UserUID
	a.UpdatedBy = s.UserUID
	action := "upload_asset"
	if updating {
		a.AssetUID = in.UID
		action = "create_asset_version"
	}
	v := entity.NewAssetVersion(a.AssetUID, 1)
	v.CreatedBy = s.UserUID
	v.FileName = in.FileName
	v.AIModel = strings.TrimSpace(in.AIModel)
	v.AIGenerated = v.AIModel != ""
	v.ChangeNote = "Submitted for human review by " + s.GetClientName()
	cleanup, err := saveAssetBlobContext(ctx, v, buf, "")
	if err != nil {
		return out, errAgentSubmit
	}
	defer func() {
		if cleanup != nil {
			cleanup()
		}
	}()
	if v.FileHash != in.SHA256 || v.AssetType == entity.AssetTypeArchive && !validStoredArchive(ctx, v) {
		return out, errAgentSubmit
	}
	commit := func() error {
		return assetWriteTransaction(entity.Db().WithContext(ctx), func(tx *gorm.DB) error {
			// Match the policy and client lock order used when disabling an agent.
			lock := clause.Locking{Strength: "UPDATE"}
			var current entity.AgentPolicy
			if err := tx.Clauses(lock).Where("client_uid = ? AND brand_uid = ?", p.ClientUID, p.BrandUID).Take(&current).Error; err != nil {
				return err
			}
			if current.Disabled || !current.Submit || !current.Assets || updating && !current.Version {
				return errAssetDenied
			}
			var client entity.Client
			if err := tx.Clauses(lock).Select("client_uid, managed_agent, auth_enabled, auth_method, auth_scope, deleted_at").
				Where("client_uid = ?", p.ClientUID).Take(&client).Error; err != nil {
				return errAssetDenied
			}
			var grant entity.Grant
			if err := tx.Clauses(lock).Select("grant_uid, user_uid, client_id, scope").
				Where("grant_uid = ? AND user_uid = ? AND client_id = ?", s.AuthID, s.UserUID, p.ClientUID).Take(&grant).Error; err != nil || !mcp.ValidManagedGrant(&client, &grant, s) {
				return errAssetDenied
			}
			if updating {
				if err := tx.Clauses(lock).Where("asset_uid = ? AND brand_id = ? AND version_uid = ?", in.UID, p.BrandUID, in.ExpectedVersionUID).Take(a).Error; err != nil {
					return err
				}
				if a.CreatedBy != s.UserUID || !a.AgentAccessAllowed(assetDate(), true) || a.FileHash == v.FileHash || a.ApprovalState != entity.ApprovalStateReview && a.ApprovalState != entity.ApprovalStateRejected {
					return errAssetDenied
				}
				var own entity.AgentActivity
				if err := tx.Where("client_uid = ? AND asset_uid = ? AND version_uid = ? AND outcome = ? AND action IN ?", p.ClientUID, a.AssetUID, a.VersionUID, "allowed", []string{"upload_asset", "create_asset_version"}).Take(&own).Error; err != nil {
					return err
				}
				v.SourceVersionID = a.VersionUID
				v.VersionNumber = a.Version + 1
			}
			currentAssetVersion(a, v)
			if !updating {
				if err := (assetFields{Title: &in.Title, CampaignID: &in.CampaignUID}).apply(a); err != nil {
					return err
				}
			}
			if err := validateAssetRelations(tx, a); err != nil {
				return err
			}
			// Capture only the kit revision under lock. A supplied pin must
			// still be authorized and current when the last chunk arrives.
			var kit entity.Brand
			if err := tx.Clauses(lock).Select("revision").Where("brand_uid = ?", current.BrandUID).Take(&kit).Error; err != nil || kit.Revision == 0 {
				return errAssetDenied
			}
			if in.ExpectedKitRevision > 0 && (in.ExpectedKitRevision != kit.Revision ||
				!s.ValidateScope(acl.ResourceBrands, acl.Permissions{acl.ActionView}) || !s.SeesAnyDetail(acl.ResourceBrands)) {
				return errAssetDenied
			}
			v.KitRevision, v.KitPinned = kit.Revision, in.ExpectedKitRevision > 0
			if in.ExpectedBriefRevision > 0 {
				// The brief may change while bytes are in flight. Lock the exact
				// shared revision until the review item and its history are saved.
				view := acl.Permissions{acl.ActionView}
				if !current.Briefs || in.CampaignUID == "" || a.CampaignID != in.CampaignUID || a.BrandID != current.BrandUID ||
					!s.ValidateScope(acl.ResourceBrands, view) || !s.ValidateScope(acl.ResourceAssets, view) {
					return errAssetDenied
				}
				var campaign entity.Campaign
				if err := tx.Clauses(lock).Select("campaign_uid").
					Where("campaign_uid = ? AND brand_id = ? AND revision = ? AND share_brief = ? AND TRIM(brief) <> ''",
						in.CampaignUID, a.BrandID, in.ExpectedBriefRevision, true).Take(&campaign).Error; err != nil {
					return errAssetDenied
				}
				v.BriefCampaignID, v.BriefRevision = campaign.CampaignUID, in.ExpectedBriefRevision
			} else if updating && in.CampaignUID != "" {
				return errAssetDenied
			}
			if in.ImportPath != "" {
				a.AssetCaption = in.ImportPath
				if cut := strings.LastIndexByte(in.ImportPath, '/'); cut >= 0 {
					a.AssetFolder = in.ImportPath[:cut]
				}
				if existing, lookupErr := matchingImport(tx, s, &current, a); lookupErr != nil {
					return lookupErr
				} else if existing.Duplicate {
					out = existing
					return errImportDuplicate
				}
			}
			if in.ReviewBatch != "" {
				if !v.AIGenerated || v.AssetType != entity.AssetTypeImage ||
					(v.MimeType != "image/webp" && v.MimeType != "image/jpeg" && v.MimeType != "image/png") {
					return errAssetDenied
				}
				// Record the exact assignment after policy, grant and brief validation.
				// A duplicate slot fails the unique index and rolls back this whole upload.
				key := agentReviewBatchKey(in, &grant, current.BrandUID)
				if in.ReviewAnchor != "" {
					// A resumed session may have a new grant, even for the same
					// user and client. Stop before committing a split batch.
					var first entity.Asset
					if err := tx.Clauses(lock).Select("asset_uid, starts_at, expires_at, delivery").
						Where("version_uid = ? AND brand_id = ? AND campaign_id = ? AND created_by = ?", in.ReviewAnchor, a.BrandID, a.CampaignID, s.UserUID).
						Where("EXISTS (SELECT 1 FROM asset_versions v WHERE v.asset_id = assets.asset_uid AND v.version_uid = assets.version_uid AND v.version_number = assets.version AND v.review_batch_key = ?)", key).
						Take(&first).Error; err != nil || !first.AgentAccessAllowed(assetDate(), true) {
						return errAssetDenied
					}
				}
				v.ReviewBatchKey, v.ReviewOption = &key, in.ReviewOption
				v.ReviewBrandID, v.ReviewCampaignID = a.BrandID, a.CampaignID
			}
			if len(in.Sources) > 0 {
				if err := recordSubmissionSources(tx, s, &current, v.VersionUID, in.Sources); err != nil {
					return err
				}
			}
			a.ApprovalState = entity.ApprovalStateReview
			if updating {
				if err := revokeAssetLinks(tx, a.AssetUID); err != nil {
					return err
				}
				r := tx.Model(a).Where("version_uid = ? AND approval_state IN ?", in.ExpectedVersionUID, []entity.ApprovalState{entity.ApprovalStateReview, entity.ApprovalStateRejected}).Select("Version", "VersionUID", "ApprovalState", "FileName", "FileHash", "FileSize", "MimeType", "AssetType", "UpdatedBy", "UpdatedAt").Updates(a)
				if r.Error != nil || r.RowsAffected != 1 {
					return errAssetConflict
				}
			} else if err := tx.Create(a).Error; err != nil {
				return err
			}
			if err := tx.Create(v).Error; err != nil {
				return err
			}
			if err := assetEvent(tx, s, a, action, v.ChangeNote); err != nil {
				return err
			}
			return tx.Create(&entity.AgentActivity{ClientUID: p.ClientUID, Action: action, AssetUID: a.AssetUID, VersionUID: a.VersionUID, Outcome: "allowed"}).Error
		})
	}
	if err = commit(); err != nil {
		if errors.Is(err, errImportDuplicate) && out.Duplicate {
			return out, nil
		}
		return mcp.AgentReceipt{}, errAgentSubmit
	}
	cleanup = nil
	return mcp.AgentReceipt{UID: a.AssetUID, VersionUID: a.VersionUID, Version: a.Version, State: string(a.ApprovalState)}, nil
}
