package mcp

import (
	"encoding/json"
	"strings"
	"testing"

	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
)

func testDetailsAsset(t *testing.T) *entity.Asset {
	t.Helper()
	asset := entity.NewAsset(entity.AssetTypeVector)
	asset.AssetTitle, asset.AssetCaption, asset.Keywords = "Rails", "hidden-caption", "hidden-keywords"
	asset.ApprovalState = entity.ApprovalStateApproved
	asset.Version = 1
	asset.CreatedBy, asset.UpdatedBy = "hidden-owner", "hidden-editor"
	asset.FileName, asset.FilePath, asset.FileHash = "hidden-file", "/hidden-storage", "hidden-hash"
	require.NoError(t, asset.Create())
	t.Cleanup(func() {
		db := entity.Db().Unscoped()
		assert.NoError(t, db.Where("asset_id = ?", asset.AssetUID).Delete(&entity.AssetRendition{}).Error)
		assert.NoError(t, db.Where("asset_id = ?", asset.AssetUID).Delete(&entity.AssetVersion{}).Error)
		assert.NoError(t, db.Delete(asset).Error)
	})
	return asset
}

func TestMCPAssetDetails(t *testing.T) {
	other := testDetailsAsset(t)
	asset := testDetailsAsset(t)
	foreign := entity.NewAssetVersion(other.AssetUID, 5)
	require.NoError(t, foreign.Create())
	first := entity.NewAssetVersion(asset.AssetUID, 1)
	first.SourceVersionID = foreign.VersionUID
	require.NoError(t, first.Create())
	second := entity.NewAssetVersion(asset.AssetUID, 2)
	second.SourceVersionID, second.FileSize = first.VersionUID, 1234
	second.AIGenerated, second.AIModel, second.AIPrompt = true, "MOSS Image", "hidden-prompt"
	second.ChangeNote, second.StoragePath, second.CreatedBy, second.FileHash = "hidden-note", "hidden-path", "hidden-creator", "hidden-digest"
	require.NoError(t, second.Create())

	for _, version := range []string{"", second.VersionUID, foreign.VersionUID} {
		item := entity.NewAssetRendition(asset.AssetUID, entity.RenditionSmall)
		item.VersionID, item.FileSize, item.Width, item.Height = version, 4800, 240, 120
		item.MimeType, item.WatermarkApplied, item.WatermarkID = "image/png", true, "hidden-watermark"
		item.FileHash, item.StoragePath = "hidden-rendition-hash", "hidden-rendition-path"
		require.NoError(t, item.Create())
	}

	// Check the structured and text output through the real MCP schemas and authorization middleware.
	server := NewLibraryServer(&sdkmcp.Implementation{Name: "asset-details-test"}, "ce", Options{})
	client := connectAuthorized(t, server, testUserSession(acl.RoleAdmin, 1, "mcp assets"))
	call := func(name string, result any) {
		t.Helper()
		res, err := client.CallTool(t.Context(), &sdkmcp.CallToolParams{Name: name, Arguments: map[string]any{"uid": asset.AssetUID}})
		require.NoError(t, err)
		require.False(t, res.IsError, res.Content)
		data, err := json.Marshal(res)
		require.NoError(t, err)
		for _, secret := range []string{"hidden-", foreign.VersionUID, other.AssetUID, "download_url", "file_hash", "ai_prompt", "change_note", "created_by", "storage_path", "copyright", "license"} {
			assert.NotContains(t, string(data), secret)
		}
		structured, err := json.Marshal(res.StructuredContent)
		require.NoError(t, err)
		require.NoError(t, json.Unmarshal(structured, result))
	}
	var details AssetDetails
	call("get_asset", &details)
	assert.Equal(t, asset.AssetUID, details.UID)
	assert.Equal(t, asset.AssetTitle, details.Title)
	assert.Equal(t, entity.ApprovalStateApproved, details.ApprovalState)
	assert.EqualValues(t, 2, details.VersionCount)
	require.Len(t, details.Renditions, 2)
	linked := 0
	for _, r := range details.Renditions {
		assert.NotEmpty(t, r.UID)
		assert.Equal(t, "image/png", r.MimeType)
		assert.Equal(t, 240, r.Width)
		assert.Equal(t, 120, r.Height)
		assert.True(t, r.WatermarkApplied)
		assert.EqualValues(t, 4800, r.SizeBytes)
		if r.VersionUID != "" {
			linked++
			assert.Equal(t, second.VersionUID, r.VersionUID)
			assert.Equal(t, 2, r.VersionNumber)
		}
	}
	assert.Equal(t, 1, linked)
	var history ListAssetVersionsOutput
	call("list_asset_versions", &history)
	assert.Equal(t, asset.AssetUID, history.AssetUID)
	assert.Equal(t, "approved", history.AssetApprovalState)
	require.Len(t, history.Items, 2)
	assert.Equal(t, second.VersionUID, history.Items[0].UID)
	assert.Equal(t, first.VersionUID, history.Items[0].SourceVersionUID)
	assert.Equal(t, 1, history.Items[0].SourceVersionNumber)
	assert.EqualValues(t, 1234, history.Items[0].SizeBytes)
	assert.True(t, history.Items[0].AIGenerated)
	assert.Equal(t, second.AIModel, history.Items[0].AIModel)
	assert.Empty(t, history.Items[1].SourceVersionUID)
	assert.False(t, history.Items[1].AIGenerated)
}

func TestMCPAssetDetailsPaging(t *testing.T) {
	asset := testDetailsAsset(t)
	req := sessionRequest(testUserSession(acl.RoleAdmin, 1, "mcp assets"))
	ctx := t.Context()
	_, empty, err := listAssetVersions(ctx, req, ListAssetVersionsInput{UID: asset.AssetUID})
	require.NoError(t, err)
	assert.Equal(t, []AssetVersionSummary{}, empty.Items)
	assert.Equal(t, defaultResultLimit, empty.Limit)
	for i := 1; i <= defaultResultLimit+1; i++ {
		version := entity.NewAssetVersion(asset.AssetUID, i)
		require.NoError(t, version.Create())
		r := entity.NewAssetRendition(asset.AssetUID, entity.RenditionFull)
		r.VersionID = version.VersionUID
		require.NoError(t, r.Create())
	}
	_, first, err := getAsset(ctx, req, GetAssetInput{UID: asset.AssetUID})
	require.NoError(t, err)
	require.Len(t, first.Renditions, defaultResultLimit)
	assert.Equal(t, defaultResultLimit, first.NextRenditionOffset)
	_, last, err := getAsset(ctx, req, GetAssetInput{UID: asset.AssetUID, RenditionOffset: first.NextRenditionOffset})
	require.NoError(t, err)
	require.Len(t, last.Renditions, 1)
	assert.Zero(t, last.NextRenditionOffset)
	assert.NotContains(t, first.Renditions, last.Renditions[0])
	_, page, err := listAssetVersions(ctx, req, ListAssetVersionsInput{UID: asset.AssetUID, Limit: 1})
	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	assert.Equal(t, defaultResultLimit+1, page.Items[0].VersionNumber)
	assert.EqualValues(t, defaultResultLimit+1, page.Total)
	assert.True(t, page.Truncated)
	assert.Equal(t, 1, page.NextOffset)
	_, rest, err := listAssetVersions(ctx, req, ListAssetVersionsInput{UID: asset.AssetUID, Limit: 1000, Offset: page.NextOffset})
	require.NoError(t, err)
	require.Len(t, rest.Items, defaultResultLimit)
	assert.Equal(t, maxResultLimit, rest.Limit)
	assert.Equal(t, defaultResultLimit, rest.Items[0].VersionNumber)
	assert.Zero(t, rest.NextOffset)
	assert.False(t, rest.Truncated)
	_, _, err = getAsset(ctx, req, GetAssetInput{UID: asset.AssetUID, RenditionOffset: -1})
	assert.Error(t, err)
	for _, in := range []ListAssetVersionsInput{{UID: asset.AssetUID, Limit: -1}, {UID: asset.AssetUID, Offset: -1}} {
		_, _, err = listAssetVersions(ctx, req, in)
		assert.Error(t, err)
	}
}

func TestMCPAssetDetailsAccess(t *testing.T) {
	asset := testDetailsAsset(t)
	admin := testUserSession(acl.RoleAdmin, 1, "mcp assets")
	denied := func(s *entity.Session, uid string) {
		t.Helper()
		req := sessionRequest(s)
		_, _, err := getAsset(t.Context(), req, GetAssetInput{UID: uid})
		assert.ErrorIs(t, err, errAssetUnavailable)
		_, _, err = listAssetVersions(t.Context(), req, ListAssetVersionsInput{UID: uid})
		assert.ErrorIs(t, err, errAssetUnavailable)
	}
	restricted := testUserSession(acl.RoleAdmin, 1, "mcp assets")
	restricted.GetUser().BasePath = "restricted"
	for _, user := range []*entity.Session{nil, restricted, testUserSession(acl.RoleAdmin, 1, "mcp"), testUserSession(acl.RoleGuest, 1, "mcp assets")} {
		denied(user, asset.AssetUID)
	}
	denied(admin, "invalid")
	denied(admin, entity.NewAsset(entity.AssetTypeImage).AssetUID)
	for _, state := range []entity.ApprovalState{entity.ApprovalStateDraft, entity.ApprovalStateReview, entity.ApprovalStateRejected} {
		asset.ApprovalState = state
		require.NoError(t, asset.Save())
		denied(admin, asset.AssetUID)
	}
	asset.ApprovalState = entity.ApprovalStatePublished
	require.NoError(t, asset.Save())
	_, visible, err := getAsset(t.Context(), sessionRequest(admin), GetAssetInput{UID: asset.AssetUID})
	require.NoError(t, err)
	assert.Equal(t, entity.ApprovalStatePublished, visible.ApprovalState)
	brand := entity.NewBrand("Deleted brand", strings.ToLower(asset.AssetUID))
	require.NoError(t, brand.Create())
	t.Cleanup(func() { assert.NoError(t, entity.Db().Unscoped().Delete(brand).Error) })
	asset.BrandID = brand.BrandUID
	require.NoError(t, asset.Save())
	require.NoError(t, brand.Delete())
	denied(admin, asset.AssetUID)
	asset.BrandID = ""
	require.NoError(t, asset.Save())
	require.NoError(t, asset.Delete())
	denied(admin, asset.AssetUID)
}
