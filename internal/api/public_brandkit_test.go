package api

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"

	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/rnd"
)

func TestPublicKitProjection(t *testing.T) {
	app, router, _ := NewApiTest()
	GetPublicBrandKit(router)
	GetPublicPressKit(router)
	GetPublicAsset(router)
	b := entity.NewBrand("Public Studio", rnd.GenerateUID(entity.BrandUID))
	b.PrimaryColor, b.Guidelines, b.Typography = "#ABCDEF", "private-guidelines", "private-font"
	b.CreatedBy, b.DefaultWatermarkID = "private-owner", "private-watermark"
	require.NoError(t, b.Create())
	t.Cleanup(func() { entity.UnscopedDb().Delete(b) })
	a := entity.NewAsset(entity.AssetTypeVector)
	a.AssetTitle, a.BrandID, a.ApprovalState = "Mark", b.BrandUID, entity.ApprovalStatePublished
	a.CreatedBy, a.FileName, a.FileHash, a.License = "private-author", "private-file.svg", "private-hash", "private-terms"
	require.NoError(t, a.Create())
	t.Cleanup(func() { entity.UnscopedDb().Delete(a) })
	r := entity.NewAssetRendition(a.AssetUID, entity.RenditionSmall)
	r.StoragePath, r.WatermarkID, r.FileHash = "private-path", "private-mark", "private-digest"
	require.NoError(t, r.Create())
	t.Cleanup(func() { entity.UnscopedDb().Delete(r) })
	root := "/api/v1/public/brands/" + b.BrandSlug
	file := "/api/v1/public/assets/" + a.AssetUID
	get := func(path string, status int) gjson.Result {
		t.Helper()
		w := PerformRequest(app, http.MethodGet, path)
		require.Equal(t, status, w.Code, path)
		require.Equal(t, "no-store", w.Header().Get("Cache-Control"))
		require.NotContains(t, w.Body.String(), "private-")
		return gjson.ParseBytes(w.Body.Bytes())
	}
	get(file, http.StatusNotFound)
	get(root+"/kit", http.StatusNotFound)
	b.PublicKit = true
	require.NoError(t, b.Save())
	for _, suffix := range []string{"/kit", "/press"} {
		out := get(root+suffix, http.StatusOK)
		require.Equal(t, b.BrandUID, out.Get("brand.UID").String())
		require.Equal(t, b.BrandName, out.Get("brand.Name").String())
		require.Equal(t, b.PrimaryColor, out.Get("brand.PrimaryColor").String())
		require.Equal(t, a.AssetUID, out.Get("assets.0.UID").String())
		require.False(t, out.Get("brand.ID").Exists())
		require.False(t, out.Get("assets.0.ID").Exists())
		if suffix == "/kit" {
			require.Equal(t, a.AssetUID, out.Get("sections.vectors.0.UID").String())
		}
	}
	detail := get(file, http.StatusOK)
	require.Equal(t, a.AssetTitle, detail.Get("asset.Title").String())
	require.Equal(t, r.RenditionUID, detail.Get("renditions.0.UID").String())
	require.False(t, detail.Get("renditions.0.StoragePath").Exists())
	r.VersionID = rnd.GenerateUID(entity.AssetVersionUID)
	require.NoError(t, r.Save())
	require.Empty(t, get(file, http.StatusOK).Get("renditions").Array())
	for _, restriction := range []struct{ start, delivery string }{{"2999-01-01", ""}, {"", "team_only"}, {"", "no_links"}} {
		a.StartsAt, a.Delivery = restriction.start, restriction.delivery
		require.NoError(t, a.Save())
		require.Empty(t, get(root+"/kit", http.StatusOK).Get("assets").Array())
		get(file, http.StatusNotFound)
	}
	a.StartsAt, a.Delivery = "", ""
	a.ExpiresAt = "2000-01-01"
	require.NoError(t, a.Save())
	require.Empty(t, get(root+"/press", http.StatusOK).Get("assets").Array())
	get(file, http.StatusNotFound)
	a.ExpiresAt, a.Version = "", 1
	require.NoError(t, a.Save())
	require.Empty(t, get(root+"/kit", http.StatusOK).Get("assets").Array())
	get(file, http.StatusNotFound)
}
