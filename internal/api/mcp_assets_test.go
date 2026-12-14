package api

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// TestServeMCP_DAMConsent verifies separate grants through the app's OAuth and MCP handlers.
func TestServeMCP_DAMConsent(t *testing.T) {
	app, router, conf, client := prepareAppTokenTest(t)
	require.NoError(t, client.SetScope("mcp brands assets").Save())
	admin := AuthenticateAdmin(app, router)
	brand := entity.NewBrand("Test kit", rnd.GenerateUID(entity.BrandUID))
	brand.PrimaryColor = "#336699"
	require.NoError(t, brand.Create())
	defer entity.Db().Unscoped().Delete(brand)
	asset := entity.NewAsset(entity.AssetTypeVector)
	asset.ApprovalState = entity.ApprovalStateApproved
	asset.BrandID = brand.BrandUID
	asset.Version = 1
	asset.VersionUID = rnd.GenerateUID(entity.AssetVersionUID)
	require.NoError(t, asset.Create())
	defer entity.Db().Unscoped().Delete(asset)
	brand.LogoAssetID = asset.AssetUID
	require.NoError(t, brand.Save())

	colors, _ := appTokens(t, app, conf, admin, client.ClientUID, []string{"brands", "mcp"})
	id := mcpInitSession(t, app, colors)
	args := map[string]any{"brand_uid": brand.BrandUID}
	palette := mcpCallTool(t, app, colors, id, "get_brand_kit", args)
	assert.Equal(t, brand.PrimaryColor, palette.Get("primary_color").String())
	assert.False(t, palette.Get("logo").Exists())
	const search = `{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"search_assets","arguments":{}}}`
	assert.Equal(t, http.StatusForbidden, mcpPost(app, search, colors, id).Code)

	both, _ := appTokens(t, app, conf, admin, client.ClientUID, []string{"assets", "brands", "mcp"})
	session := mcpInitSession(t, app, both)
	assert.Equal(t, asset.AssetUID, mcpCallTool(t, app, both, session, "get_brand_kit", args).Get("logo.uid").String())
	// Re-approval cannot make an incompatible replacement a logo.
	asset.AssetType = entity.AssetTypeDocument
	require.NoError(t, asset.Save())
	assert.False(t, mcpCallTool(t, app, both, session, "get_brand_kit", args).Get("logo").Exists())
	asset.AssetType = entity.AssetTypeImage
	require.NoError(t, asset.Save())
	assert.Equal(t, asset.AssetUID, mcpCallTool(t, app, both, session, "get_brand_kit", args).Get("logo.uid").String())
	assert.Equal(t, http.StatusForbidden, mcpPost(app, `{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"search_media","arguments":{}}}`, both, session).Code)
	asset.ApprovalState = entity.ApprovalStateDraft
	require.NoError(t, asset.Save())
	assert.False(t, mcpCallTool(t, app, both, session, "get_brand_kit", args).Get("logo").Exists())
}
