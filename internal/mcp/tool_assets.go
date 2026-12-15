package mcp

import (
	"context"
	"errors"
	"strings"
	"time"

	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"
	"gorm.io/gorm"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/rnd"
)

const assetColumns = "asset_uid, asset_title, asset_folder, asset_type, approval_state, mime_type, file_size, brand_id, campaign_id, project_id, updated_at, created_at, version, version_uid, expires_at"

var assetAccess = ToolAccess{Resource: acl.ResourceAssets, Action: acl.ActionView}
var errAssetUnavailable = errors.New("asset not found or unavailable")
var errDAMQuery = errors.New("could not read the requested library records")

// AssetSummary describes a managed record, never a filesystem location or download capability.
type AssetSummary struct {
	Folder            string               `json:"folder,omitempty"`
	CurrentVersion    int                  `json:"current_version"`
	CurrentVersionUID string               `json:"current_version_uid,omitempty"`
	ExpiresAt         string               `json:"expires_at,omitempty" jsonschema:"valid through this date in UTC, if recorded"`
	UID               string               `json:"uid"`
	Title             string               `json:"title"`
	Type              entity.AssetType     `json:"type"`
	ApprovalState     entity.ApprovalState `json:"approval_state"`
	MimeType          string               `json:"mime_type,omitempty"`
	SizeBytes         int64                `json:"size_bytes"`
	BrandID           string               `json:"brand_id,omitempty"`
	CampaignID        string               `json:"campaign_id,omitempty"`
	ProjectID         string               `json:"project_id,omitempty"`
	UpdatedAt         time.Time            `json:"updated_at"`
}

func summarizeAsset(a *entity.Asset) AssetSummary {
	return AssetSummary{Folder: a.AssetFolder, CurrentVersion: a.Version, CurrentVersionUID: a.VersionUID, ExpiresAt: a.ExpiresAt, UID: a.AssetUID, Title: a.AssetTitle, Type: a.AssetType, ApprovalState: a.ApprovalState,
		MimeType: a.MimeType, SizeBytes: a.FileSize, BrandID: a.BrandID, CampaignID: a.CampaignID, ProjectID: a.ProjectID, UpdatedAt: a.UpdatedAt}
}

// Managed Files accepts free-text brand names as well as brand UIDs.
// Keep unbranded records while excluding references to soft-deleted brands.
func managedAssets(ctx context.Context) *gorm.DB {
	db := entity.Db().WithContext(ctx)
	// Only the per-call grant check in authorizeTools supplies this policy.
	// A broad catalog token never gets a managed agent's delivery privileges.
	p := agentPolicy(ctx)
	removed := db.Unscoped().Model(&entity.Brand{}).Select("1").Where("brands.brand_uid = assets.brand_id AND brands.deleted_at IS NOT NULL")
	q := db.Model(&entity.Asset{}).Select(assetColumns).
		Where("version > 0 AND approval_state IN ?", []entity.ApprovalState{entity.ApprovalStateApproved, entity.ApprovalStatePublished}).
		Scopes(entity.AssetRightsActiveSQL("", time.Now().UTC().Format(time.DateOnly)), entity.AssetAgentDeliverySQL("", p != nil)).
		Where("NOT EXISTS (?)", removed)
	if p != nil {
		if p.Disabled || !p.Assets || !rnd.IsUID(p.BrandUID, entity.BrandUID) {
			return q.Where("1 = 0")
		}
		q = q.Where("brand_id = ?", p.BrandUID)
	}
	return q
}

func visibleAsset(ctx context.Context, req *sdkmcp.CallToolRequest, uid string) (*entity.Asset, error) {
	s := RequestSession(req)
	uid = strings.ToLower(strings.TrimSpace(uid))
	if !damAllowed(s) || !s.SeesAnyDetail(acl.ResourceAssets) || !rnd.IsUID(uid, entity.AssetUID) {
		return nil, errAssetUnavailable
	}
	var a entity.Asset
	if err := managedAssets(ctx).Where("asset_uid = ?", uid).Take(&a).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, errAssetUnavailable
		}
		return nil, errDAMQuery
	}
	return &a, nil
}

// SearchAssetsInput filters the DAM catalog independently of the photo index.
type SearchAssetsInput struct {
	VisualQuery   string `json:"visual_query,omitempty" jsonschema:"managed agents only, describe 1 to 12 concepts such as calm beach at sunset. Locally ranks image, vector and video titles, keywords and captions by related terms. Other filters still apply."`
	Query         string `json:"query,omitempty" jsonschema:"literal text in the title or keywords"`
	BrandID       string `json:"brand_id,omitempty" jsonschema:"exact brand field in Managed Files or UID from list_brands"`
	CampaignID    string `json:"campaign_id,omitempty" jsonschema:"exact campaign identifier"`
	ProjectID     string `json:"project_id,omitempty" jsonschema:"exact project identifier"`
	Type          string `json:"type,omitempty" jsonschema:"image, vector, document, video, audio, archive or other"`
	ApprovalState string `json:"approval_state,omitempty" jsonschema:"approved or published. Omit to include both."`
	MimeType      string `json:"mime_type,omitempty" jsonschema:"exact MIME type such as image/svg+xml"`
	Limit         int    `json:"limit,omitempty" jsonschema:"default 20, maximum 50"`
	Offset        int    `json:"offset,omitempty" jsonschema:"next_offset from the previous result"`
}

type assetPage struct {
	Items      []AssetSummary `json:"items"`
	NextOffset int            `json:"next_offset,omitempty"`
	Truncated  bool           `json:"truncated"`
}

// likeLiteral makes % and _ searchable as characters on both SQLite and MariaDB.
func likeLiteral(q string) string {
	return "%" + strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(q) + "%"
}

// searchAssets applies visibility and catalog filters before selecting a literal or ranked page.
func searchAssets(ctx context.Context, req *sdkmcp.CallToolRequest, in SearchAssetsInput) (*sdkmcp.CallToolResult, assetPage, error) {
	var out assetPage
	s := RequestSession(req)
	if !damAllowed(s) || !s.SeesAnyDetail(acl.ResourceAssets) {
		return nil, out, errAssetUnavailable
	}
	limit, err := validateLimit(in.Limit)
	if err != nil {
		return nil, out, err
	}
	if _, err = validateOffset(in.Offset); err != nil {
		return nil, out, err
	}
	q, err := validateString("query", in.Query)
	if err != nil {
		return nil, out, err
	}
	db := managedAssets(ctx)
	if q != "" {
		pattern := likeLiteral(q)
		db = db.Where("(LOWER(asset_title) LIKE ? ESCAPE '!' OR LOWER(keywords) LIKE ? ESCAPE '!')", pattern, pattern)
	}
	if in.BrandID != "" {
		if len(in.BrandID) > 42 || strings.TrimSpace(in.BrandID) == "" {
			return nil, out, errors.New("invalid brand_id")
		}
		db = db.Where("brand_id = ?", in.BrandID)
	}
	if len(in.CampaignID) > 42 || len(in.ProjectID) > 42 || len(in.MimeType) > 100 {
		return nil, out, errors.New("invalid campaign, project or MIME type length")
	}
	if in.CampaignID != "" {
		db = db.Where("campaign_id = ?", in.CampaignID)
	}
	if in.ProjectID != "" {
		db = db.Where("project_id = ?", in.ProjectID)
	}
	if in.MimeType != "" {
		db = db.Where("mime_type = ?", strings.ToLower(in.MimeType))
	}
	switch entity.AssetType(in.Type) {
	case "":
	case entity.AssetTypeImage, entity.AssetTypeVector, entity.AssetTypeDocument, entity.AssetTypeVideo, entity.AssetTypeAudio, entity.AssetTypeArchive, entity.AssetTypeOther:
		db = db.Where("asset_type = ?", in.Type)
	default:
		return nil, out, errors.New("unknown asset type")
	}
	switch entity.ApprovalState(in.ApprovalState) {
	case "":
	case entity.ApprovalStateApproved, entity.ApprovalStatePublished:
		db = db.Where("approval_state = ?", in.ApprovalState)
	default:
		return nil, out, errors.New("approval_state must be approved or published")
	}
	var rows []entity.Asset
	if in.VisualQuery != "" {
		p := agentPolicy(ctx)
		if p == nil || p.Disabled || !p.Assets || !s.IsOAuthApp() || !s.HasScope() {
			return nil, out, errAgentAccess
		}
		rows, err = visualAssets(db, in.VisualQuery, limit, in.Offset)
		if err != nil {
			return nil, out, err
		}
	} else if err = db.Order("updated_at DESC, id DESC").Limit(limit + 1).Offset(in.Offset).Find(&rows).Error; err != nil {
		return nil, out, errDAMQuery
	}
	if len(rows) > limit {
		out.Truncated = true
		out.NextOffset = in.Offset + limit
		rows = rows[:limit]
	}
	out.Items = make([]AssetSummary, len(rows))
	for i := range rows {
		out.Items[i] = summarizeAsset(&rows[i])
	}
	return nil, out, nil
}
