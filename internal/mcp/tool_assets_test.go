package mcp

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/auth/oauth"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/rnd"
)

func testManagedBrand(t *testing.T) *entity.Brand {
	t.Helper()
	slug := rnd.GenerateUID(entity.BrandUID)
	brand := entity.NewBrand("Studio %_! "+slug, slug)
	brand.PrimaryColor = "#1984cc"
	brand.BrandDescription = "hidden-description"
	require.NoError(t, brand.Create())
	t.Cleanup(func() { assert.NoError(t, entity.Db().Unscoped().Delete(brand).Error) })
	return brand
}

func TestDAMSearch(t *testing.T) {
	ctx := context.Background()
	req := sessionRequest(testUserSession(acl.RoleAdmin, 1, "mcp assets"))
	brand := testManagedBrand(t)
	for _, state := range []entity.ApprovalState{entity.ApprovalStateDraft, entity.ApprovalStateRejected, entity.ApprovalStateReview, entity.ApprovalStateApproved, entity.ApprovalStatePublished} {
		a := testDetailsAsset(t)
		a.BrandID = brand.BrandUID
		a.CampaignID = "spring"
		a.ProjectID = "audio"
		a.MimeType = "image/svg+xml"
		a.Keywords = "hero! 100%_new"
		a.ApprovalState = state
		require.NoError(t, a.Save())
	}
	in := SearchAssetsInput{Query: "HERO! 100%_", BrandID: brand.BrandUID, CampaignID: "spring", ProjectID: "audio", MimeType: "image/svg+xml", Type: "vector", Limit: 1}
	_, first, err := searchAssets(ctx, req, in)
	require.NoError(t, err)
	require.Len(t, first.Items, 1)
	assert.True(t, first.Truncated)
	assert.Equal(t, 1, first.NextOffset)
	in.Offset = first.NextOffset
	_, second, err := searchAssets(ctx, req, in)
	require.NoError(t, err)
	require.Len(t, second.Items, 1)
	assert.False(t, second.Truncated)
	assert.NotEqual(t, first.Items[0].UID, second.Items[0].UID)
	assert.ElementsMatch(t, []entity.ApprovalState{entity.ApprovalStateApproved, entity.ApprovalStatePublished}, []entity.ApprovalState{first.Items[0].ApprovalState, second.Items[0].ApprovalState})
	in.Limit = 50
	in.Offset = 0
	in.ApprovalState = "approved"
	_, approved, err := searchAssets(ctx, req, in)
	require.NoError(t, err)
	require.Len(t, approved.Items, 1)
	assert.Equal(t, entity.ApprovalStateApproved, approved.Items[0].ApprovalState)
	for _, bad := range []SearchAssetsInput{{ApprovalState: "draft"}, {BrandID: " "}, {Limit: -1}, {Offset: -2}, {Type: "xyz"}} {
		_, _, err = searchAssets(ctx, req, bad)
		require.Error(t, err)
	}
	for _, q := range []string{"%", "_", "!", "' OR 1=1"} {
		_, page, err := searchAssets(ctx, req, SearchAssetsInput{BrandID: brand.BrandUID, Query: "Rails" + q})
		require.NoError(t, err)
		assert.Empty(t, page.Items)
	}
	require.NoError(t, brand.Delete())
	_, page, err := searchAssets(ctx, req, in)
	require.NoError(t, err)
	assert.Empty(t, page.Items)
	_, err = visibleAsset(ctx, req, approved.Items[0].UID)
	assert.ErrorIs(t, err, errAssetUnavailable)
}

func TestDAMBrandKit(t *testing.T) {
	ctx := context.Background()
	brand := testManagedBrand(t)
	logo := testDetailsAsset(t)
	logo.BrandID = brand.BrandUID
	require.NoError(t, logo.Save())
	brand.LogoAssetID = logo.AssetUID
	require.NoError(t, brand.Save())
	server := NewLibraryServer(&sdkmcp.Implementation{Name: "test"}, "ce", Options{})
	asApp := func(scope string) *sdkmcp.ClientSession {
		user := testUserSession(acl.RoleAdmin, 1, "").GetUser()
		client := entity.NewClient()
		require.NoError(t, client.Create())
		t.Cleanup(func() { require.NoError(t, entity.UnscopedDb().Delete(client).Error) })
		grant := &entity.Grant{Scope: scope, UserUID: user.UserUID, ClientID: client.ClientUID, RefreshHash: "test"}
		require.NoError(t, grant.Create())
		t.Cleanup(func() { require.NoError(t, grant.Delete()) })
		return connectAuthorized(t, server, oauth.NewAccessToken(grant, user, authn.GrantAuthorizationCode))
	}
	readKit := func(session *sdkmcp.ClientSession) brandKit {
		result, err := session.CallTool(ctx, &sdkmcp.CallToolParams{Name: "get_brand_kit", Arguments: map[string]any{"brand_uid": brand.BrandUID}})
		require.NoError(t, err)
		require.False(t, result.IsError)
		data, err := json.Marshal(result.StructuredContent)
		require.NoError(t, err)
		assert.NotContains(t, string(data), "hidden-")
		var kit brandKit
		require.NoError(t, json.Unmarshal(data, &kit))
		return kit
	}
	brands := asApp("mcp brands")
	assert.ElementsMatch(t, append(append([]string{}, ToolNames...), "list_brands", "get_brand_kit"), toolNames(t, brands))
	limited := readKit(brands)
	assert.Equal(t, brand.PrimaryColor, limited.PrimaryColor)
	assert.Nil(t, limited.Logo)
	denied, err := brands.CallTool(ctx, &sdkmcp.CallToolParams{Name: "search_assets", Arguments: map[string]any{}})
	require.NoError(t, err)
	require.True(t, denied.IsError)
	assets := asApp("mcp assets")
	assert.ElementsMatch(t, append(append([]string{}, ToolNames...), "search_assets", "get_asset", "list_asset_versions"), toolNames(t, assets))
	both := asApp("mcp brands assets")
	full := readKit(both)
	require.NotNil(t, full.Logo)
	assert.Equal(t, logo.AssetUID, full.Logo.UID)
	logo.ApprovalState = entity.ApprovalStateDraft
	require.NoError(t, logo.Save())
	assert.Nil(t, readKit(both).Logo)
	logo.ApprovalState = entity.ApprovalStatePublished
	logo.BrandID = testManagedBrand(t).BrandUID
	require.NoError(t, logo.Save())
	assert.Nil(t, readKit(both).Logo)
	req := sessionRequest(testUserSession(acl.RoleAdmin, 1, "mcp brands"))
	_, list, err := listBrands(ctx, req, brandFilter{Query: brand.BrandName})
	require.NoError(t, err)
	require.Len(t, list.Items, 1)
	assert.Equal(t, brand.BrandUID, list.Items[0].UID)
	require.NoError(t, brand.Delete())
	_, _, err = getBrandKit(ctx, req, brandKitInput{BrandUID: brand.BrandUID})
	assert.ErrorIs(t, err, errBrandUnavailable)
	_, list, err = listBrands(ctx, req, brandFilter{Query: brand.BrandName})
	require.NoError(t, err)
	assert.Empty(t, list.Items)
}

// Keep the same sessions open while the owner changes delivery and availability.
// Only the assigned agent's detail tool may release recorded usage information.
func TestDAMAgentUsagePermissions(t *testing.T) {
	const scope = "mcp brands assets"
	b := testManagedBrand(t)
	a := testDetailsAsset(t)
	v := entity.NewAssetVersion(a.AssetUID, a.Version)
	require.NoError(t, v.Create())
	a.BrandID, a.VersionUID = b.BrandUID, v.VersionUID
	a.License, a.RightsOwner, a.CreditLine = "Private usage terms", "Rights studio", "Credit studio"
	a.StartsAt = time.Now().UTC().Format(time.DateOnly)
	require.NoError(t, a.Save())
	b.LogoAssetID = a.AssetUID
	b.LogoVariants = []entity.BrandLogo{{Name: "Logo variant", AssetID: a.AssetUID}}
	require.NoError(t, b.Save())
	server := NewLibraryServer(&sdkmcp.Implementation{Name: "agent-rights"}, "ce", Options{})
	p := &entity.AgentPolicy{BrandUID: b.BrandUID, Assets: true}
	token := brandKitToken(t, p, scope)
	managed := connectAuthorized(t, server, token)
	legacy := brandKitSession(t, server, nil, scope)
	account := connectAuthorized(t, server, testUserSession(acl.RoleAdmin, 1, scope))
	read := func(session *sdkmcp.ClientSession, name string, args any, denied, rights bool) gjson.Result {
		t.Helper()
		r, err := session.CallTool(t.Context(), &sdkmcp.CallToolParams{Name: name, Arguments: args})
		require.NoError(t, err)
		require.Equal(t, denied, r.IsError, name)
		if !rights {
			raw, err := json.Marshal(r)
			require.NoError(t, err)
			for _, secret := range []string{"usage_terms", "rights_owner", "credit_line", "starts_at", "delivery", a.License, a.RightsOwner, a.CreditLine} {
				require.NotContains(t, string(raw), secret, name)
			}
		}
		if denied {
			require.Nil(t, r.StructuredContent)
			return gjson.Result{}
		}
		data, err := json.Marshal(r.StructuredContent)
		require.NoError(t, err)
		return gjson.ParseBytes(data)
	}
	check := func(session *sdkmcp.ClientSession, visible, agent bool) {
		t.Helper()
		page := read(session, "search_assets", SearchAssetsInput{BrandID: b.BrandUID}, false, false)
		require.Equal(t, visible, page.Get("items.0.uid").String() == a.AssetUID)
		kit := read(session, "get_brand_kit", brandKitInput{BrandUID: b.BrandUID}, false, false)
		require.Equal(t, visible, kit.Get("logo").Exists())
		require.Equal(t, visible && agent, kit.Get("logo_variants").Exists())
		read(session, "list_asset_versions", ListAssetVersionsInput{UID: a.AssetUID}, !visible, false)
		info := read(session, "get_asset", GetAssetInput{UID: a.AssetUID}, !visible, visible && agent)
		if visible && agent {
			require.Equal(t, a.License, info.Get("usage_terms").String())
			require.Equal(t, a.RightsOwner, info.Get("rights_owner").String())
			require.Equal(t, a.CreditLine, info.Get("credit_line").String())
			require.Equal(t, a.StartsAt, info.Get("starts_at").String())
			require.Equal(t, a.Delivery, info.Get("delivery").String())
		}
	}
	check(managed, true, true)
	check(legacy, true, false)
	check(account, true, false)
	a.Delivery = "no_links"
	require.NoError(t, a.Save())
	check(managed, true, true)
	check(legacy, false, false)
	check(account, false, false)
	a.StartsAt = "2099-01-01"
	require.NoError(t, a.Save())
	check(managed, false, true)
	a.StartsAt, a.Delivery = "", "team_only"
	require.NoError(t, a.Save())
	check(managed, false, true)
	check(legacy, false, false)

	// Replacing a grant cannot bypass restrictions or reactivate its old session.
	require.Positive(t, entity.DeleteClientGrants(p.ClientUID))
	grant := &entity.Grant{UserUID: token.UserUID, ClientID: p.ClientUID, Scope: scope, RefreshHash: "replacement"}
	require.NoError(t, grant.Create())
	t.Cleanup(func() { require.NoError(t, grant.Delete()) })
	reconnected := connectAuthorized(t, server, oauth.NewAccessToken(grant, token.GetUser(), authn.GrantAuthorizationCode))
	check(reconnected, false, true)
	a.Delivery = "no_links"
	require.NoError(t, a.Save())
	check(reconnected, true, true)
	read(managed, "get_asset", GetAssetInput{UID: a.AssetUID}, true, false)
	// Legacy records can have NULL in newly added columns.
	require.NoError(t, entity.Db().Model(&entity.Asset{}).Where("asset_uid = ?", a.AssetUID).
		Updates(map[string]any{"delivery": nil, "starts_at": nil, "rights_owner": nil, "credit_line": nil}).Error)
	check(legacy, true, false)
	info := read(reconnected, "get_asset", GetAssetInput{UID: a.AssetUID}, false, true)
	for _, field := range []string{"delivery", "starts_at", "rights_owner", "credit_line"} {
		require.False(t, info.Get(field).Exists(), field)
	}
}

// Managed Files permits a free-text brand and records expiration as an inclusive UTC date.
func TestDAMManagedFiles(t *testing.T) {
	ctx := context.Background()
	req := sessionRequest(testUserSession(acl.RoleAdmin, 1, "mcp assets"))
	a := testDetailsAsset(t)
	a.BrandID = "Studio One"
	a.License = "private contract"
	a.ExpiresAt = time.Now().UTC().Format(time.DateOnly)
	a.Version = 2
	a.VersionUID = rnd.GenerateUID(entity.AssetVersionUID)
	require.NoError(t, a.Save())
	in := SearchAssetsInput{BrandID: a.BrandID}
	_, r, err := searchAssets(ctx, req, in)
	require.NoError(t, err)
	require.Len(t, r.Items, 1)
	assert.Equal(t, a.VersionUID, r.Items[0].CurrentVersionUID)
	data, err := json.Marshal(r.Items[0])
	require.NoError(t, err)
	assert.NotContains(t, string(data), a.License)
	for _, v := range []struct {
		date    string
		version int
	}{{"2000-01-01", 2}, {"", 0}} {
		a.Version = v.version
		a.ExpiresAt = v.date
		require.NoError(t, a.Save())
		_, r, err = searchAssets(ctx, req, in)
		require.NoError(t, err)
		assert.Empty(t, r.Items)
		_, err = visibleAsset(ctx, req, a.AssetUID)
		assert.ErrorIs(t, err, errAssetUnavailable)
	}
}
