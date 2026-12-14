package api

import (
	"context"
	"errors"
	"slices"
	"strings"

	"gorm.io/gorm"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/mcp"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// Bind receipts to the client that actually committed the current version.
// Two agents can share an OAuth owner and brand without sharing a review.
func currentAgentSubmission(db *gorm.DB, uid, versionUID, brand string) *gorm.DB {
	return db.Table("assets AS a").
		Joins("JOIN asset_versions AS v ON v.asset_id = a.asset_uid AND v.version_uid = a.version_uid AND v.version_number = a.version AND v.created_by = a.created_by").
		Joins("JOIN brands AS b ON b.brand_uid = a.brand_id AND b.deleted_at IS NULL").
		Joins("JOIN agent_activities AS act ON act.version_uid = a.version_uid AND act.asset_uid = a.asset_uid AND act.outcome = ? AND act.action IN ?", "allowed", []string{"upload_asset", "create_asset_version"}).
		Joins("JOIN agent_policies AS p ON p.client_uid = act.client_uid AND p.brand_uid = a.brand_id AND p.disabled = ? AND p.assets = ? AND p.submit = ?", false, true, true).
		Joins("JOIN auth_clients AS c ON c.client_uid = p.client_uid AND c.deleted_at IS NULL AND c.managed_agent = ? AND c.auth_enabled = ?", true, true).
		Joins("JOIN auth_grants AS g ON g.client_id = p.client_uid AND g.user_uid = a.created_by").
		Where("a.asset_uid = ? AND a.version_uid = ? AND a.brand_id = ? AND a.deleted_at IS NULL", uid, versionUID, brand).
		Scopes(entity.AssetRightsActiveSQL("a", assetDate()), entity.AssetAgentDeliverySQL("a", true))
}

type reviewRecipient struct {
	GrantUID   string `gorm:"column:grant_uid"`
	Scope      string
	ClientName string
}

// Sharing is an explicit human decision. Normal notes remain internal.
func agentReviewRecipient(db *gorm.DB, s *entity.Session, a *entity.Asset) (reviewRecipient, error) {
	var to reviewRecipient
	provider := s.GetProvider()
	interactive := provider.SupportsPasswordAuthentication() && authn.GrantPassword.Equal(s.GrantType) ||
		provider.IsOIDC() && authn.GrantAuthorizationCode.Equal(s.GrantType)
	if a.ApprovalState != entity.ApprovalStateReview || a.BrandID == "" || !interactive || s.IsClient() || s.IsApplication() || s.HasScope() || s.HasClient() || get.Config().DisableMCP() {
		return to, nil
	}
	err := currentAgentSubmission(db, a.AssetUID, a.VersionUID, a.BrandID).
		Select("g.grant_uid, g.scope, c.client_name").
		Where("a.approval_state = ? AND a.version = ?", entity.ApprovalStateReview, a.Version).
		Take(&to).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return reviewRecipient{}, nil
	}
	if err != nil {
		return reviewRecipient{}, err
	}
	scopes := strings.Fields(to.Scope)
	if !slices.Contains(scopes, "mcp") || !slices.Contains(scopes, "assets") {
		return reviewRecipient{}, nil
	}
	return to, nil
}

func feedbackRecipient(tx *gorm.DB, s *entity.Session, a *entity.Asset, edit assetEdit) (string, error) {
	if !edit.ShareWithAgent {
		if edit.ReviewVersionUID != "" {
			return "", errAssetInput
		}
		return "", nil
	}
	if (edit.ApprovalState != entity.ApprovalStateApproved && edit.ApprovalState != entity.ApprovalStateRejected) ||
		strings.TrimSpace(edit.ChangeNote) == "" || edit.assetFields != (assetFields{}) {
		return "", errAssetInput
	}
	if edit.ReviewVersionUID == "" || edit.ReviewVersionUID != a.VersionUID {
		return "", errAssetConflict
	}
	to, err := agentReviewRecipient(tx, s, a)
	if err != nil {
		return "", err
	}
	if to.GrantUID == "" || to.ClientName == "" {
		return "", errAssetDenied
	}
	return to.GrantUID, nil
}

// Status returns neither an asset nor a history. Select only the latest
// decision and release a note only when that exact decision opted in.
func (managedAgentFiles) Status(ctx context.Context, s *entity.Session, p *entity.AgentPolicy, in mcp.AgentStatusRequest) (mcp.AgentStatus, error) {
	var out mcp.AgentStatus
	conf := get.Config()
	if conf.Public() || conf.Portal() || conf.DisableMCP() || s == nil || !s.IsOAuthApp() || !s.IsRegistered() ||
		p == nil || p.Disabled || !p.Assets || !p.Submit || !assetGrant(s, acl.ActionCreate) ||
		!rnd.IsUID(in.UID, entity.AssetUID) || !rnd.IsUID(in.VersionUID, entity.AssetVersionUID) {
		return out, errAgentFile
	}
	var row struct {
		Version       int
		ApprovalState entity.ApprovalState
		Revisions     bool
		Feedback      string
	}
	err := currentAgentSubmission(entity.Db().WithContext(ctx), in.UID, in.VersionUID, p.BrandUID).
		Where("g.grant_uid = ?", s.AuthID).
		Where("a.created_by = ? AND p.client_uid = ?", s.UserUID, p.ClientUID).
		Where("a.approval_state IN ?", []entity.ApprovalState{entity.ApprovalStateReview, entity.ApprovalStateRejected, entity.ApprovalStateApproved, entity.ApprovalStatePublished}).
		Select(`a.version, a.approval_state, p.version AS revisions,
			COALESCE((SELECT CASE WHEN e.feedback_grant_uid = g.grant_uid AND e.action = a.approval_state
				THEN e.note ELSE '' END FROM asset_events AS e
				WHERE e.asset_id = a.asset_uid AND e.version = a.version AND e.action IN ('approved','rejected')
				ORDER BY e.id DESC LIMIT 1), '') AS feedback`).
		Take(&row).Error
	if err != nil {
		return out, errAgentFile
	}
	out.UID, out.VersionUID, out.Version, out.State = in.UID, in.VersionUID, row.Version, string(row.ApprovalState)
	if row.ApprovalState == entity.ApprovalStateRejected || row.ApprovalState == entity.ApprovalStateApproved {
		out.Feedback = row.Feedback
	}
	out.CanRevise = (row.ApprovalState == entity.ApprovalStateReview || row.ApprovalState == entity.ApprovalStateRejected) &&
		p.Version && row.Revisions && !conf.ReadOnly() && conf.Settings().Features.Upload && featureEdit.Enabled() &&
		!conf.Settings().Features.DisableAssetVersioning && assetGrant(s, acl.ActionVersion)
	return out, nil
}
