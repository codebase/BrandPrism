package mcp

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/png"
	"testing"

	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/rnd"
)

type previewFiles struct {
	AgentFiles
	data   []byte
	revoke bool
}

// Preview simulates the thumbnail decoder, including a policy change during decoding.
func (f *previewFiles) Preview(_ context.Context, _ *entity.Session, p *entity.AgentPolicy, _ AgentSource) ([]byte, error) {
	if f.revoke {
		if err := entity.Db().Model(p).Where("client_uid = ?", p.ClientUID).Update("download", false).Error; err != nil {
			return nil, err
		}
	}
	return f.data, nil
}

// TestAssetPreview checks scopes, format bounds, native MCP image delivery and revocation.
func TestAssetPreview(t *testing.T) {
	brand := testManagedBrand(t)
	a := testDetailsAsset(t)
	a.BrandID, a.AssetType, a.VersionUID = brand.BrandUID, entity.AssetTypeImage, rnd.GenerateUID(entity.AssetVersionUID)
	require.NoError(t, a.Save())
	files := &previewFiles{}
	implementation := &sdkmcp.Implementation{Name: "preview"}
	server := NewLibraryServer(implementation, "ce", Options{Files: files})
	const scope = "mcp assets"
	p := &entity.AgentPolicy{BrandUID: brand.BrandUID, Assets: true, Download: true}
	token := brandKitToken(t, p, scope)
	client := connectAuthorized(t, server, token)
	in := AgentSource{UID: a.AssetUID, VersionUID: a.VersionUID}
	require.Contains(t, toolNames(t, client), previewAssetTool)
	reference := connectAuthorized(t, NewLibraryServer(implementation, "ce", Options{}), token)
	require.NotContains(t, toolNames(t, reference), previewAssetTool)
	for _, denied := range []*sdkmcp.ClientSession{
		brandKitSession(t, server, nil, scope),
		brandKitSession(t, server, &entity.AgentPolicy{BrandUID: brand.BrandUID, Assets: true}, scope),
		connectAuthorized(t, server, testUserSession(acl.RoleAdmin, 1, scope)),
	} {
		require.NotContains(t, toolNames(t, denied), previewAssetTool)
		campaignCall(t, denied, previewAssetTool, in, true)
	}
	img := image.NewNRGBA(image.Rect(0, 0, 64, 32))
	require.Empty(t, previewColor(img))
	for y := range 32 {
		for x := range 64 {
			img.SetNRGBA(x, y, color.NRGBA{R: 255, A: 255})
		}
	}
	var buf bytes.Buffer
	require.NoError(t, png.Encode(&buf, img))
	var wide bytes.Buffer
	require.NoError(t, png.Encode(&wide, image.NewNRGBA(image.Rect(0, 0, 129, 4))))
	for _, data := range [][]byte{nil, []byte("private-error"), buf.Bytes()[:40], wide.Bytes(), make([]byte, AgentChunkBytes+1)} {
		files.data = data
		campaignCall(t, client, previewAssetTool, in, true)
	}
	files.data = buf.Bytes()
	campaignCall(t, client, previewAssetTool, AgentSource{UID: in.UID, VersionUID: rnd.GenerateUID(entity.AssetVersionUID)}, true)
	res, err := client.CallTool(t.Context(), &sdkmcp.CallToolParams{Name: previewAssetTool, Arguments: in})
	require.NoError(t, err)
	require.False(t, res.IsError, res.Content)
	require.Len(t, res.Content, 1)
	content := res.Content[0].(*sdkmcp.ImageContent)
	require.Equal(t, "image/png", content.MIMEType)
	require.Equal(t, files.data, content.Data)
	summary := campaignCall(t, client, previewAssetTool, in, false)
	require.Equal(t, "red", summary.Get("dominant_color").String())
	require.EqualValues(t, 64, summary.Get("width").Int())
	require.EqualValues(t, 32, summary.Get("height").Int())
	require.Equal(t, in.VersionUID, summary.Get("version_uid").String())
	files.revoke = true
	campaignCall(t, client, previewAssetTool, in, true)
	require.NotContains(t, toolNames(t, client), previewAssetTool)
	decision, _ := AuthorizeTool(token, previewAssetTool)
	require.Equal(t, ToolRefused, decision)
}
