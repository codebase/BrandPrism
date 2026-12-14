package mcp

import (
	"encoding/json"
	"testing"

	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/auth/oauth"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/form"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/rnd"
)

func brandKitSession(t *testing.T, server *sdkmcp.Server, policy *entity.AgentPolicy, scope string) *sdkmcp.ClientSession {
	t.Helper()
	return connectAuthorized(t, server, brandKitToken(t, policy, scope))
}

// A nil policy represents an earlier OAuth registration with no brand binding.
func brandKitToken(t *testing.T, policy *entity.AgentPolicy, scope string) *entity.Session {
	t.Helper()
	user := testUserSession(acl.RoleAdmin, 1, "").GetUser()
	frm := form.NewClient()
	frm.ClientName = "Brand kit " + rnd.GenerateUID(entity.ClientUID)
	frm.AuthMethod, frm.AuthScope = authn.MethodPKCE.String(), "mcp brands assets"
	frm.RedirectURIs = []string{"https://example.org/callback"}
	client := entity.NewClient().SetFormValues(frm)
	if policy == nil {
		require.NoError(t, client.Create())
	} else {
		require.NoError(t, entity.SaveAgentRegistration(client, policy, ""))
	}
	t.Cleanup(func() {
		for _, model := range []any{&entity.AgentActivity{}, &entity.AgentPolicy{}, &entity.Client{}} {
			require.NoError(t, entity.UnscopedDb().Where("client_uid = ?", client.ClientUID).Delete(model).Error)
		}
	})
	grant := &entity.Grant{UserUID: user.UserUID, ClientID: client.ClientUID, Scope: scope, RefreshHash: "test"}
	require.NoError(t, grant.Create())
	t.Cleanup(func() { require.NoError(t, grant.Delete()) })
	return oauth.NewAccessToken(grant, user, authn.GrantAuthorizationCode)
}

func TestDAMBrandKitAgent(t *testing.T) {
	const both = "mcp brands assets"
	server := NewLibraryServer(&sdkmcp.Implementation{Name: "brand-kit-test"}, "ce", Options{})
	b, other := testManagedBrand(t), testManagedBrand(t)
	b.Palette = []entity.BrandColor{{Name: "Ink", Hex: "#101012"}, {Name: "Sky", Hex: "#00CCFF"}}
	b.Revision, b.Typography, b.Guidelines = 7, "System Sans", "Use clear space."
	primary := testDetailsAsset(t)
	primary.BrandID = b.BrandUID
	require.NoError(t, primary.Save())
	b.LogoAssetID = primary.AssetUID
	add := func(name string, edit func(*entity.Asset)) *entity.Asset {
		t.Helper()
		a := testDetailsAsset(t)
		a.BrandID = b.BrandUID
		version := entity.NewAssetVersion(a.AssetUID, a.Version)
		require.NoError(t, version.Create())
		a.VersionUID = version.VersionUID
		if edit != nil {
			edit(a)
		}
		require.NoError(t, a.Save())
		b.LogoVariants = append(b.LogoVariants, entity.BrandLogo{Name: name, AssetID: a.AssetUID})
		return a
	}
	vector := add("Wordmark", nil)
	add("hidden-other", func(a *entity.Asset) { a.BrandID = other.BrandUID })
	add("hidden-expired", func(a *entity.Asset) { a.ExpiresAt = "2001-01-01" })
	add("hidden-review", func(a *entity.Asset) { a.ApprovalState = entity.ApprovalStateReview })
	add("hidden-document", func(a *entity.Asset) { a.AssetType = entity.AssetTypeDocument })
	add("hidden-no-version", func(a *entity.Asset) { a.VersionUID = rnd.GenerateUID(entity.AssetVersionUID) })
	add("hidden-other-version", func(a *entity.Asset) { a.VersionUID = vector.VersionUID })
	add("hidden-old-version", func(a *entity.Asset) { a.Version++ })
	require.NoError(t, add("hidden-deleted", nil).Delete())
	image := add("Symbol", func(a *entity.Asset) {
		a.AssetType, a.ApprovalState = entity.AssetTypeImage, entity.ApprovalStatePublished
	})
	// Preserve the saved order even if the database returns the vector first.
	last := len(b.LogoVariants) - 1
	b.LogoVariants[0], b.LogoVariants[last] = b.LogoVariants[last], b.LogoVariants[0]
	require.NoError(t, b.Save())

	call := func(session *sdkmcp.ClientSession, uid string) *sdkmcp.CallToolResult {
		t.Helper()
		result, err := session.CallTool(t.Context(), &sdkmcp.CallToolParams{Name: "get_brand_kit", Arguments: brandKitInput{BrandUID: uid}})
		require.NoError(t, err)
		return result
	}
	read := func(session *sdkmcp.ClientSession) gjson.Result {
		t.Helper()
		result := call(session, b.BrandUID)
		require.False(t, result.IsError, result.Content)
		data, err := json.Marshal(result)
		require.NoError(t, err)
		require.NotContains(t, string(data), "hidden-")
		data, err = json.Marshal(result.StructuredContent)
		require.NoError(t, err)
		return gjson.ParseBytes(data)
	}

	for _, scope := range []string{"mcp brands", both} {
		legacy := read(brandKitSession(t, server, nil, scope))
		require.Equal(t, b.PrimaryColor, legacy.Get("primary_color").String())
		require.Equal(t, scope == both, legacy.Get("logo").Exists())
		for _, key := range []string{"revision", "palette", "logo_variants", "typography", "guidelines"} {
			require.False(t, legacy.Get(key).Exists(), key)
		}
	}
	// Neither a broad token nor the registration alone grants asset detail.
	for _, assets := range []bool{true, false} {
		scope := both
		if assets {
			scope = "mcp brands"
		}
		kit := read(brandKitSession(t, server, &entity.AgentPolicy{BrandUID: b.BrandUID, Assets: assets}, scope))
		require.EqualValues(t, b.Revision, kit.Get("revision").Uint())
		require.JSONEq(t, `[{"name":"Ink","hex":"#101012"},{"name":"Sky","hex":"#00CCFF"}]`, kit.Get("palette").Raw)
		require.False(t, kit.Get("logo").Exists())
		require.False(t, kit.Get("logo_variants").Exists())
	}
	p := &entity.AgentPolicy{BrandUID: b.BrandUID, Assets: true}
	session := brandKitSession(t, server, p, both)
	require.True(t, call(session, other.BrandUID).IsError)
	kit := read(session)
	require.Equal(t, primary.AssetUID, kit.Get("logo.uid").String())
	require.EqualValues(t, 2, kit.Get("logo_variants.#").Int())
	require.Equal(t, "Symbol", kit.Get("logo_variants.0.name").String())
	require.Equal(t, image.AssetUID, kit.Get("logo_variants.0.asset.uid").String())
	require.Equal(t, image.VersionUID, kit.Get("logo_variants.0.asset.current_version_uid").String())
	require.Equal(t, "Wordmark", kit.Get("logo_variants.1.name").String())
	require.Equal(t, vector.AssetUID, kit.Get("logo_variants.1.asset.uid").String())

	image.ApprovalState = entity.ApprovalStateReview
	require.NoError(t, image.Save())
	require.NoError(t, vector.Delete())
	require.False(t, read(session).Get("logo_variants").Exists())

	// Corrupt or imported records must still honor the maximum query and output sizes.
	for len(b.Palette) <= entity.MaxBrandColors {
		b.Palette = append(b.Palette, b.Palette[0])
	}
	b.LogoVariants = nil
	for len(b.LogoVariants) <= entity.MaxBrandLogos {
		add("Alternate", nil)
	}
	require.NoError(t, b.Save())
	kit = read(session)
	require.EqualValues(t, entity.MaxBrandColors, kit.Get("palette.#").Int())
	require.EqualValues(t, entity.MaxBrandLogos, kit.Get("logo_variants.#").Int())
	require.NoError(t, b.Delete())
	require.True(t, call(session, b.BrandUID).IsError)
}
