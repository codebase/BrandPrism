package api

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/rnd"
)

func TestBrandKitIdentity(t *testing.T) {
	app, router, conf := NewApiTest()
	prepareConfigOptionsSuccessTest(t, conf)
	conf.Options().ReadOnly = false
	edit := conf.Settings().Features.Edit
	t.Cleanup(func() { conf.Settings().Features.Edit = edit })
	conf.Settings().Features.Edit = true
	Brands(router)
	SearchAssets(router)
	GetPublicBrandKit(router)
	token := AuthenticateAdmin(app, router)
	require.NotEmpty(t, token)
	deleteSessionOnCleanup(t, token)
	const root = "/api/v1/brands"
	type body = map[string]any
	request := func(method, path string, input body, code int) []byte {
		t.Helper()
		raw, err := json.Marshal(input)
		require.NoError(t, err)
		r := httptest.NewRequest(method, path, bytes.NewReader(raw))
		header.SetAuthorization(r, token)
		r.Header.Set(header.ContentType, "application/json")
		w := httptest.NewRecorder()
		app.ServeHTTP(w, r)
		require.Equal(t, code, w.Code, w.Body.String())
		return w.Body.Bytes()
	}
	decode := func(data []byte) savedBrand {
		t.Helper()
		var result savedBrand
		require.NoError(t, json.Unmarshal(data, &result))
		return result
	}
	name := "Studio " + rnd.GenerateUID(entity.BrandUID)
	for _, bad := range []any{
		[]body{{"Name": " ", "Hex": "#FFFFFF"}},
		[]body{{"Name": "Ink", "Hex": "#123"}},
		[]body{{"Name": "Ink", "Hex": "#FFFFFF", "URL": "invalid"}},
		[]body{{"Name": "Blue", "Hex": "#333333"}, {"Name": " blue ", "Hex": "#333399"}},
		[]body{{"Name": "Été", "Hex": "#AABBCC"}, {"Name": "E\u0301té", "Hex": "#FFFFFF"}},
		[]body{{"Name": "Bad\u202Ename", "Hex": "#FFAAFF"}},
		[]body{{"Name": strings.Repeat("A", 49), "Hex": "#FFAAFF"}},
		make([]entity.BrandColor, entity.MaxBrandColors+1),
	} {
		request("POST", root, body{"Name": name, "Palette": bad}, 400)
	}
	kit := decode(request("POST", root, body{
		"Name": name, "PrimaryColor": "#123456", "SecondaryColor": "#778899",
		"Palette": []body{{"Name": " Cyan ", "Hex": "#00Bbdd"}, {"Name": "深海", "Hex": "#012345"}},
	}, 201))
	path := root + "/" + kit.UID
	t.Cleanup(func() { entity.UnscopedDb().Where("brand_uid = ?", kit.UID).Delete(&entity.Brand{}) })
	read := func() savedBrand { return decode(request("GET", path, nil, 200)) }
	require.Equal(t, []entity.BrandColor{{Name: "Cyan", Hex: "#00BBDD"}, {Name: "深海", Hex: "#012345"}}, read().Palette)
	require.NotNil(t, kit.LogoVariants)
	require.Empty(t, kit.LogoVariants)
	asset := func() *entity.Asset {
		t.Helper()
		a := entity.NewAsset(entity.AssetTypeVector)
		v := entity.NewAssetVersion(a.AssetUID, 1)
		a.BrandID, a.Version, a.VersionUID, a.ApprovalState = kit.UID, 1, v.VersionUID, entity.ApprovalStateApproved
		require.NoError(t, a.Create())
		t.Cleanup(func() { entity.UnscopedDb().Delete(a) })
		require.NoError(t, v.Create())
		t.Cleanup(func() { entity.UnscopedDb().Delete(v) })
		return a
	}
	official, alt, other := asset(), asset(), asset()
	alt.ApprovalState = entity.ApprovalStatePublished
	require.NoError(t, alt.Save())
	const picker = "/api/v1/assets?kit_logo=true"
	request("GET", picker, nil, 400)
	request("GET", picker+"&brand_id=legacy", nil, 400)
	request("GET", "/api/v1/assets?kit_logo=invalid", nil, 400)
	list := func() string { return string(request("GET", picker+"&brand_id="+kit.UID, nil, 200)) }
	require.Contains(t, list(), alt.AssetUID)
	require.Contains(t, list(), official.AssetUID)
	require.JSONEq(t, "[]", string(request("GET", picker+"&brand_id="+rnd.GenerateUID(entity.BrandUID), nil, 200)))
	variants := []entity.BrandLogo{{Name: "For dark surfaces", AssetID: alt.AssetUID}, {Name: "Small format", AssetID: other.AssetUID}}
	request("PUT", path, body{"LogoVariants": variants}, 400)
	for _, bad := range [][]entity.BrandLogo{
		{{Name: "A", AssetID: official.AssetUID}},
		{{Name: "", AssetID: alt.AssetUID}},
		{{Name: "A", AssetID: "not-a-file"}},
		{{Name: "A", AssetID: alt.AssetUID}, {Name: "a", AssetID: other.AssetUID}},
		{{Name: "A", AssetID: alt.AssetUID}, {Name: "B", AssetID: alt.AssetUID}},
		make([]entity.BrandLogo, entity.MaxBrandLogos+1),
	} {
		request("PUT", path, body{"Revision": 1, "LogoAssetID": official.AssetUID, "LogoVariants": bad}, 400)
	}
	change := body{"Revision": 1, "LogoAssetID": official.AssetUID, "LogoVariants": variants}
	request("PUT", path, change, 200)
	request("PUT", path, change, 409)
	request("PUT", path, body{"Revision": 2, "LogoAssetID": alt.AssetUID}, 400)
	loaded := read()
	require.Equal(t, variants, loaded.LogoVariants)
	require.Equal(t, kit.Palette, loaded.Palette)
	require.Equal(t, official.AssetUID, loaded.LogoAssetID)
	require.Equal(t, uint(2), loaded.Revision)

	// Test both read-time suppression and rejection of invalid references on write.
	change["Revision"] = 2
	before := *alt
	for _, invalidate := range []func(*entity.Asset){
		func(a *entity.Asset) { a.BrandID = rnd.GenerateUID(entity.BrandUID) },
		func(a *entity.Asset) { a.ExpiresAt = "2000-01-01" },
		func(a *entity.Asset) { a.StartsAt = "2999-01-01" },
		func(a *entity.Asset) { a.ApprovalState = entity.ApprovalStateReview },
		func(a *entity.Asset) { a.AssetType = entity.AssetTypeDocument },
		func(a *entity.Asset) { a.VersionUID = rnd.GenerateUID(entity.AssetVersionUID) },
		func(a *entity.Asset) { a.Version = 2 },
	} {
		*alt = before
		invalidate(alt)
		require.NoError(t, alt.Save())
		require.NotContains(t, list(), alt.AssetUID)
		require.Contains(t, list(), official.AssetUID)
		for _, route := range []string{path, root + "?count=1000"} {
			result := string(request("GET", route, nil, 200))
			require.Contains(t, result, variants[1].AssetID)
			require.NotContains(t, result, variants[0].AssetID)
			require.NotContains(t, result, variants[0].Name)
		}
		request("PUT", path, change, 400)
	}
	// Editing only text leaves a temporarily ineligible mark attached.
	request("PUT", path, body{"Revision": 2, "Guidelines": "Keep sufficient contrast."}, 200)
	*alt = before
	require.NoError(t, alt.Save())
	require.Equal(t, variants, read().LogoVariants)
	// A public kit must not pick up private names or alternate IDs.
	require.NoError(t, entity.Db().Model(&entity.Brand{}).Where("brand_uid = ?", kit.UID).Update("public_kit", true).Error)
	public := string(request("GET", "/api/v1/public/brands/"+kit.Slug+"/kit", nil, 200))
	require.NotContains(t, public, variants[0].Name)
	require.NotContains(t, public, variants[0].AssetID)
	require.NotContains(t, public, "#00BBDD")
	request("PUT", path, body{"Revision": 3, "Palette": []entity.BrandColor{}, "LogoVariants": []entity.BrandLogo{}}, 200)
	loaded = read()
	require.Empty(t, loaded.LogoVariants)
	require.Empty(t, loaded.Palette)
	require.Equal(t, official.AssetUID, loaded.LogoAssetID)
	require.Equal(t, kit.PrimaryColor, loaded.PrimaryColor)
	require.Equal(t, kit.SecondaryColor, loaded.SecondaryColor)
}
