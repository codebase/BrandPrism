package mcp

import (
	"strings"
	"testing"

	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/entity"
)

// TestVisualConcepts covers alias expansion, whole words, plurals and local category lookup.
func TestVisualConcepts(t *testing.T) {
	for _, example := range []struct{ query, match, unrelated string }{
		{"Find photos of beaches", "summer COAST-line", "briefcase"},
		{"A calm blue logo", "Serene navy wordmark", "blueberry catalogs"},
		{"cities", "Urban skyline", "electricity"},
		{"red", "crimson", "credited"},
		{"birds", "peacock", "desk"},
		{"food", "pizza", "water"},
		{"café", "CAFÉ", "cafe"},
	} {
		q, err := parseVisualQuery(example.query)
		require.NoError(t, err)
		require.Positive(t, q.score(example.match), example.query)
		require.Zero(t, q.score(example.unrelated), example.query)
	}
	q, err := parseVisualQuery("beach at sunset")
	require.NoError(t, err)
	require.Greater(t, q.score("coastal", "dusk"), q.score("beach"))
	require.Greater(t, q.score("beach"), q.score("coast"))
	require.Equal(t, q.score("coast"), q.score("coast coast", "seashore"))
	for _, bad := range []string{" ", "the photos", "!%__", strings.Repeat("x", maxQueryLength+1), "one two three four five six seven eight nine ten eleven twelve thirteen"} {
		_, err = parseVisualQuery(bad)
		require.Error(t, err)
	}
}

// TestDAMVisualSearch exercises the authorized tool, ranking and page boundaries.
func TestDAMVisualSearch(t *testing.T) {
	brand, other := testManagedBrand(t), testManagedBrand(t)
	add := func(name string) *entity.Asset {
		t.Helper()
		a := testDetailsAsset(t)
		v := entity.NewAssetVersion(a.AssetUID, a.Version)
		require.NoError(t, v.Create())
		a.BrandID, a.VersionUID, a.AssetTitle, a.AssetType = brand.BrandUID, v.VersionUID, name, entity.AssetTypeImage
		a.Keywords, a.AssetCaption = "private-keywords", "private-caption"
		require.NoError(t, a.Save())
		return a
	}
	first := add("Sunset on the beach")
	second := add("Summer")
	second.AssetCaption = "private-caption at dusk"
	second.Keywords = "coastal, private-keywords"
	second.ApprovalState, second.Delivery = entity.ApprovalStatePublished, entity.AssetDeliveryNoLinks
	second.CampaignID, second.ProjectID = "summer", "web"
	require.NoError(t, second.Save())
	last := add("Beach")
	add("Studio")
	for _, hide := range []func(*entity.Asset){
		func(a *entity.Asset) { a.AssetType = entity.AssetTypeDocument },
		func(a *entity.Asset) { a.BrandID = other.BrandUID },
		func(a *entity.Asset) { a.Delivery = entity.AssetDeliveryTeamOnly },
		func(a *entity.Asset) { a.ApprovalState = entity.ApprovalStateReview },
		func(a *entity.Asset) { a.StartsAt = "2099-01-01" },
		func(a *entity.Asset) { a.ExpiresAt = "2001-01-01" },
		func(a *entity.Asset) { a.Version++ },
		func(a *entity.Asset) { a.VersionUID = first.VersionUID },
	} {
		a := add("private-beach sunset")
		hide(a)
		require.NoError(t, a.Save())
	}
	server := NewLibraryServer(&sdkmcp.Implementation{Name: "visual-search"}, "ce", Options{})
	const scope = "mcp assets"
	in := SearchAssetsInput{VisualQuery: "Show me a beach at sunset", Limit: 2}
	client := brandKitSession(t, server, &entity.AgentPolicy{BrandUID: brand.BrandUID, Assets: true}, scope)
	read := func(input SearchAssetsInput) []string {
		t.Helper()
		page := campaignCall(t, client, "search_assets", input, false)
		require.NotContains(t, page.Raw, "data_base64")
		var ids []string
		for _, item := range page.Get("items").Array() {
			ids = append(ids, item.Get("uid").String())
		}
		if page.Get("truncated").Bool() {
			require.Equal(t, int64(input.Limit+input.Offset), page.Get("next_offset").Int())
		}
		return ids
	}
	require.Equal(t, []string{first.AssetUID, second.AssetUID}, read(in))
	in.Offset = 2
	require.Equal(t, []string{last.AssetUID}, read(in))
	in.Offset = 3
	require.Empty(t, read(in))
	in.Offset, in.Query = 0, "summer"
	require.Equal(t, []string{second.AssetUID}, read(in))
	in.Query, in.CampaignID, in.ProjectID, in.ApprovalState = "", "summer", "web", "published"
	require.Equal(t, []string{second.AssetUID}, read(in))
	in.BrandID = other.BrandUID
	require.Empty(t, read(in))
	campaignCall(t, brandKitSession(t, server, nil, scope), "search_assets", in, true)
	campaignCall(t, client, "search_assets", SearchAssetsInput{VisualQuery: "!"}, true)
	require.NoError(t, brand.Delete())
	campaignCall(t, client, "search_assets", SearchAssetsInput{VisualQuery: "beach"}, true)
}
