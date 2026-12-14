package api

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/rnd"
)

func TestSavedBrandKit(t *testing.T) {
	app, router, conf := NewApiTest()
	prepareConfigOptionsSuccessTest(t, conf)
	conf.Options().ReadOnly = false
	edit := conf.Settings().Features.Edit
	t.Cleanup(func() { conf.Settings().Features.Edit = edit })
	conf.Settings().Features.Edit = true
	Brands(router)
	GetPublicBrandKit(router)
	GetPublicPressKit(router)
	token := AuthenticateAdmin(app, router)
	require.NotEmpty(t, token)
	deleteSessionOnCleanup(t, token)
	const root = "/api/v1/brands"
	request := func(method, route, body, key, origin string, want int) []byte {
		t.Helper()
		r := httptest.NewRequest(method, route, strings.NewReader(body))
		if key != "" {
			header.SetAuthorization(r, key)
		}
		if origin != "" {
			r.Header.Set(header.Origin, origin)
		}
		r.Header.Set(header.ContentType, "application/json")
		w := httptest.NewRecorder()
		app.ServeHTTP(w, r)
		require.Equal(t, want, w.Code, w.Body.String())
		return w.Body.Bytes()
	}
	send := func(method, route, body string, want int) []byte {
		t.Helper()
		return request(method, route, body, token, "", want)
	}
	request("GET", root, "", "", "", 401)
	request("POST", root, `{"Name":"Test"}`, token, "https://other.example.org", 403)
	for _, bad := range []string{`{}`, `{"Name":" "}`, `{"Name":"x","PrimaryColor":"red"}`, `{"Name":"x","PublicKit":true}`, `{"Name":"x","CreatedBy":"other"}`} {
		send("POST", root, bad, 400)
	}
	send("GET", root+"?count=2000", "", 400)
	create := func() savedBrand {
		name := "Studio " + rnd.GenerateUID(entity.BrandUID)
		payload := `{"Name":"` + name + `","PrimaryColor":"#1ab7ff","Typography":"Inter 500","Guidelines":"Clear space of 1x."}`
		body := send("POST", root, payload, 201)
		var b savedBrand
		require.NoError(t, json.Unmarshal(body, &b))
		require.True(t, rnd.IsUID(b.UID, entity.BrandUID))
		t.Cleanup(func() {
			entity.UnscopedDb().Where("brand_id = ?", b.UID).Delete(&entity.Campaign{})
			entity.UnscopedDb().Where("brand_uid = ?", b.UID).Delete(&entity.Brand{})
		})
		require.Equal(t, name, b.Name)
		require.Equal(t, "#1AB7FF", b.PrimaryColor)
		require.Equal(t, "Inter 500", b.Typography)
		require.Equal(t, "Clear space of 1x.", b.Guidelines)
		require.Equal(t, uint(1), b.Revision)
		require.NotContains(t, string(body), "CreatedBy")
		send("POST", root, payload, 409)
		return b
	}
	b, another := create(), create()
	path := root + "/" + b.UID
	require.Contains(t, string(send("GET", root, "", 200)), b.UID)
	for _, route := range []string{"kit", "press"} {
		request("GET", "/api/v1/public/brands/"+b.Slug+"/"+route, "", "", "", 404)
	}
	send("POST", path+"/campaigns", `{"Name":"   "}`, 400)
	const name = `{"Name":"Spring launch"}`
	var campaign entity.Campaign
	require.NoError(t, json.Unmarshal(send("POST", path+"/campaigns", name, 201), &campaign))
	require.True(t, rnd.IsUID(campaign.CampaignUID, entity.CampaignUID))
	require.Equal(t, b.UID, campaign.BrandID)
	send("POST", path+"/campaigns", name, 409)
	send("POST", root+"/"+another.UID+"/campaigns", name, 201)
	asset := entity.NewAsset(entity.AssetTypeVector)
	asset.BrandID, asset.CampaignID = "Legacy brand", "Winter"
	require.NoError(t, validateAssetRelations(entity.Db(), asset))
	asset.BrandID = rnd.GenerateUID(entity.BrandUID)
	require.ErrorIs(t, validateAssetRelations(entity.Db(), asset), errAssetInput)
	asset.BrandID, asset.CampaignID = another.UID, campaign.CampaignUID
	require.ErrorIs(t, validateAssetRelations(entity.Db(), asset), errAssetInput)
	asset.BrandID = b.UID
	require.NoError(t, validateAssetRelations(entity.Db(), asset))
	asset.Version, asset.VersionUID = 1, rnd.GenerateUID(entity.AssetVersionUID)
	require.NoError(t, asset.Create())
	t.Cleanup(func() { entity.UnscopedDb().Delete(asset) })
	logo := `{"LogoAssetID":"` + asset.AssetUID + `","Revision":1}`
	send("PUT", path, logo, 400)
	asset.ApprovalState = entity.ApprovalStateApproved
	asset.ExpiresAt = "2000-01-01"
	require.NoError(t, asset.Save())
	send("PUT", path, logo, 400)
	asset.ExpiresAt = ""
	require.NoError(t, asset.Save())
	// A referenced revision must actually exist, even for the primary mark.
	send("PUT", path, logo, 400)
	version := entity.NewAssetVersion(asset.AssetUID, 1)
	version.VersionUID = asset.VersionUID
	require.NoError(t, version.Create())
	t.Cleanup(func() { entity.UnscopedDb().Delete(version) })
	send("PUT", root+"/"+another.UID, logo, 400)
	var updated savedBrand
	require.NoError(t, json.Unmarshal(send("PUT", path, logo, 200), &updated))
	require.Equal(t, asset.AssetUID, updated.LogoAssetID)
	require.Equal(t, b.Typography, updated.Typography)
	require.Equal(t, uint(2), updated.Revision)
	require.Equal(t, []entity.Campaign{campaign}, updated.Campaigns)
	send("PUT", path, logo, 409)
	asset.ApprovalState = entity.ApprovalStateReview
	require.NoError(t, asset.Save())
	require.NotContains(t, string(send("GET", path, "", 200)), asset.AssetUID)

	user := entity.NewUser()
	user.UserName = rnd.GenerateUID(entity.UserUID)
	user.UserRole = acl.RoleContributor.String()
	user.CanLogin = true
	require.NoError(t, user.Create())
	t.Cleanup(func() {
		db := entity.UnscopedDb()
		db.Delete(&entity.UserDetails{}, "user_uid = ?", user.UserUID)
		db.Delete(&entity.UserSettings{}, "user_uid = ?", user.UserUID)
		db.Delete(user)
	})
	member := entity.NewSession(3600, 0).SetUser(user).SetGrantType(authn.GrantPassword)
	require.NoError(t, member.Create())
	t.Cleanup(func() { _ = member.Delete() })
	request("GET", root, "", member.AuthToken(), "", 200)
	request("POST", root, name, member.AuthToken(), "", 403)
	request("PUT", path, name, member.AuthToken(), "", 403)
	request("POST", path+"/campaigns", name, member.AuthToken(), "", 403)
	conf.Options().ReadOnly = true
	send("PUT", path, name, 403)
	send("GET", root, "", 200)
}
