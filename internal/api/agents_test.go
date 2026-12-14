package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"

	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/rnd"
)

func TestAgentSettings(t *testing.T) {
	app, router, conf, other := prepareAppTokenTest(t)
	Agents(router)
	opts := conf.Options()
	previous := *opts
	t.Cleanup(func() { *opts = previous })
	const site = "https://library.example.org"
	const path = "/api/v1/agents"
	opts.SiteUrl = site + "/"
	opts.DisableMCP = false
	opts.DisableSettings = false
	opts.ReadOnly = false
	admin := AuthenticateAdmin(app, router)
	require.NotEmpty(t, admin)
	deleteSessionOnCleanup(t, admin)
	brand := entity.NewBrand("BrandPrism", rnd.GenerateUID(entity.BrandUID))
	require.NoError(t, brand.Create())
	t.Cleanup(func() { entity.Db().Unscoped().Delete(brand) })
	request := func(method, route, body, auth, origin string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, site+route, strings.NewReader(body))
		if auth != "" {
			header.SetAuthorization(r, auth)
		}
		if origin != "" {
			r.Header.Set(header.Origin, origin)
		}
		if body != "" {
			r.Header.Set(header.ContentType, "application/json")
		}
		w := httptest.NewRecorder()
		app.ServeHTTP(w, r)
		return w
	}
	call := func(method, route, body string) *httptest.ResponseRecorder {
		return request(method, route, body, admin, site)
	}
	clientFields := `{"name":"Test Designer","callback":"` + testAppCallback + `","brandUID":"` + brand.BrandUID + `"`
	body := clientFields + `,"assets":true,"download":true,"submit":true,"version":true}`
	withBriefs := clientFields + `,"assets":true,"briefs":true,"download":true,"submit":true,"version":true}`
	require.Equal(t, http.StatusUnauthorized, request("GET", path, "", "", "").Code)
	require.Equal(t, http.StatusForbidden, request("POST", path, body, admin, "https://other.example.org").Code)
	require.Equal(t, http.StatusNotFound, call("DELETE", path+"/"+other.ClientUID, "").Code)
	require.False(t, entity.FindClientByUID(other.ClientUID).Disabled())
	require.Equal(t, http.StatusBadRequest, call("GET", path+"?count=1001", "").Code)
	for _, invalid := range []string{
		clientFields + `,"briefs":true}`,
		strings.Replace(body, testAppCallback, "http://example.net/callback", 1),
		strings.Replace(body, testAppCallback, "https://example.net/callback?secret=hi", 1),
		strings.Replace(body, `"assets":true`, `"assets":false`, 1),
		strings.Replace(body, `"submit":true`, `"submit":false`, 1),
		strings.Replace(body, brand.BrandUID, "", 1),
		strings.Replace(body, `"download":true`, `"admin":true`, 1),
	} {
		require.Equal(t, http.StatusBadRequest, call("POST", path, invalid).Code)
	}
	require.Equal(t, http.StatusNotFound, call("POST", path, strings.Replace(body, brand.BrandUID, rnd.GenerateUID(entity.BrandUID), 1)).Code)
	registered := func(w *httptest.ResponseRecorder) agentResponse {
		t.Helper()
		require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
		var item agentResponse
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &item))
		require.True(t, rnd.IsUID(item.ClientUID, entity.ClientUID))
		t.Cleanup(func() {
			entity.DeleteClientGrants(item.ClientUID)
			entity.Db().Where("client_uid = ?", item.ClientUID).Delete(&entity.AgentActivity{})
			entity.Db().Where("client_uid = ?", item.ClientUID).Delete(&entity.AgentPolicy{})
			entity.Db().Unscoped().Where("client_uid = ?", item.ClientUID).Delete(&entity.Client{})
		})
		require.Equal(t, brand.BrandUID, item.BrandUID)
		require.Equal(t, conf.OAuthResourceUrl(), item.Endpoint)
		require.Equal(t, testAppCallback, item.Callback)
		require.NotContains(t, w.Body.String(), "secret")
		require.False(t, item.Connected)
		client := entity.FindClientByUID(item.ClientUID)
		require.True(t, client.IsApp())
		require.True(t, client.ManagedAgent)
		return item
	}
	a := registered(call("POST", path, withBriefs))
	require.True(t, a.Briefs)
	require.Equal(t, http.StatusBadRequest, call("GET", path+"?brand_uid=invalid", "").Code)
	require.JSONEq(t, "[]", call("GET", path+"?brand_uid="+rnd.GenerateUID(entity.BrandUID), "").Body.String())
	require.Contains(t, call("GET", path+"?count=1&brand_uid="+brand.BrandUID, "").Body.String(), a.ClientUID)
	require.ElementsMatch(t, []string{"mcp", "brands", "assets"}, strings.Fields(a.Scopes))
	require.True(t, a.Download && a.Submit && a.Version)
	agentURL := path + "/" + a.ClientUID
	consent := func(scope string) gjson.Result {
		t.Helper()
		q := testAuthorizeQuery(conf, a.ClientUID)
		q.Set("scope", scope)
		id := authorizeRequestID(t, app, q)
		w := call("POST", "/api/v1/oauth/consent", `{"request":"`+id+`"}`)
		require.Equal(t, http.StatusOK, w.Code, w.Body.String())
		return gjson.Get(w.Body.String(), "agent")
	}
	info := consent("mcp brands assets")
	require.Equal(t, brand.BrandUID, info.Get("brandUID").String())
	require.Equal(t, brand.BrandName, info.Get("brandName").String())
	require.True(t, info.Get("download").Bool() && info.Get("submit").Bool() && info.Get("version").Bool())
	require.True(t, info.Get("briefs").Bool())
	kit := consent("mcp brands")
	require.False(t, kit.Get("download").Bool())
	require.False(t, kit.Get("briefs").Bool())
	require.False(t, consent("mcp assets").Get("briefs").Bool())
	token, _ := appTokens(t, app, conf, admin, a.ClientUID, []string{"assets", "brands", "mcp"})
	require.NotEmpty(t, token)
	require.NotEqual(t, http.StatusOK, request("GET", path, "", token, site).Code)
	w := call("GET", path, "")
	require.Equal(t, http.StatusOK, w.Code)
	require.Contains(t, w.Body.String(), a.ClientUID)
	require.Contains(t, w.Body.String(), `"connected":true`)
	require.NotContains(t, w.Body.String(), token)
	require.NoError(t, entity.RecordAgentActivity(a.ClientUID, "get_brand_kit", "", "allowed"))
	w = call("GET", agentURL+"/activity?count=1", "")
	require.Equal(t, http.StatusOK, w.Code)
	require.Equal(t, "get_brand_kit", gjson.Get(w.Body.String(), "0.action").String())
	require.False(t, gjson.Get(w.Body.String(), "1").Exists())
	t.Run("SubmissionHistory", func(t *testing.T) {
		client := registered(call("POST", path, body))
		endpoint := path + "/" + client.ClientUID
		activity := endpoint + "/activity"
		db := entity.Db()
		asset := entity.NewAsset(entity.AssetTypeImage)
		asset.BrandID, asset.AssetTitle, asset.CreatedBy = brand.BrandUID, "Homepage", "private-creator"
		first := entity.NewAssetVersion(asset.AssetUID, 1)
		next := entity.NewAssetVersion(asset.AssetUID, 2)
		currentAssetVersion(asset, next)
		asset.ApprovalState = entity.ApprovalStateApproved
		require.NoError(t, db.Create(asset).Error)
		t.Cleanup(func() {
			db.Where("asset_id = ?", asset.AssetUID).Delete(&entity.AssetVersion{})
			db.Unscoped().Delete(asset)
		})
		for _, v := range []*entity.AssetVersion{first, next} {
			v.CreatedBy, v.AIPrompt, v.StoragePath = asset.CreatedBy, "private-prompt", "private-path"
			require.NoError(t, db.Create(v).Error)
		}
		record := func(action, uid, version, outcome string) {
			t.Helper()
			require.NoError(t, db.Create(&entity.AgentActivity{
				ClientUID: client.ClientUID, Action: action, AssetUID: uid, VersionUID: version, Outcome: outcome,
			}).Error)
		}
		record("get_submission_status", asset.AssetUID, next.VersionUID, "allowed")
		record("upload_asset", asset.AssetUID, first.VersionUID, "failed")
		record("create_asset_version", asset.AssetUID, next.VersionUID, "denied")
		record("upload_asset", asset.AssetUID, next.VersionUID, "allowed")
		record("upload_asset", rnd.GenerateUID(entity.AssetUID), first.VersionUID, "allowed")
		record("upload_asset", asset.AssetUID, rnd.GenerateUID(entity.AssetVersionUID), "allowed")
		record("upload_asset", asset.AssetUID, first.VersionUID, "allowed")
		record("create_asset_version", asset.AssetUID, next.VersionUID, "allowed")
		list := func(query string) []gjson.Result {
			t.Helper()
			page := call("GET", activity+query, "")
			require.Equal(t, http.StatusOK, page.Code, page.Body.String())
			for _, denied := range []string{"private-", "grantUID", "callback", "access_token", token} {
				require.NotContains(t, page.Body.String(), denied)
			}
			return gjson.ParseBytes(page.Body.Bytes()).Array()
		}
		require.Equal(t, http.StatusUnauthorized, request("GET", activity, "", "", "").Code)
		require.NotEqual(t, http.StatusOK, request("GET", activity, "", token, site).Code)
		rows := list("")
		require.GreaterOrEqual(t, len(rows), 8)
		require.Equal(t, asset.AssetUID, rows[0].Get("assetUID").String())
		require.Equal(t, next.VersionUID, rows[0].Get("versionUID").String())
		require.JSONEq(t, `{"title":"Homepage","version":2,"current":true,"approvalState":"approved"}`, rows[0].Get("submission").Raw)
		require.JSONEq(t, `{"title":"Homepage","version":1,"current":false}`, rows[1].Get("submission").Raw)
		for _, row := range rows[2:] {
			require.False(t, row.Get("submission").Exists())
		}
		page := list("?count=1&offset=1")
		require.Len(t, page, 1)
		require.Equal(t, rows[1].Raw, page[0].Raw)

		const submissions = "?filter=submissions"
		for _, invalid := range []string{"?filter=unknown", "?filter=", submissions + "&filter=unknown"} {
			require.Equal(t, http.StatusBadRequest, call("GET", activity+invalid, "").Code)
		}
		record("upload_asset", "", first.VersionUID, "allowed")
		record("create_asset_version", asset.AssetUID, "", "allowed")
		record("get_submission_status", asset.AssetUID, next.VersionUID, "allowed")
		require.Equal(t, "get_submission_status", list("?count=1")[0].Get("action").String())
		filtered := list(submissions)
		require.Len(t, filtered, 5)
		for i := range filtered {
			require.Equal(t, rows[i].Raw, filtered[i].Raw)
		}
		require.Equal(t, rows[0].Raw, list(submissions + "&count=1")[0].Raw)
		require.Equal(t, rows[1].Raw, list(submissions + "&count=1&offset=1")[0].Raw)
		require.Empty(t, list(submissions+"&offset=5"))

		// A retired agent needs no credentials for its owner to see past work.
		require.Equal(t, http.StatusNoContent, call("DELETE", endpoint, "").Code)
		require.NoError(t, db.Model(asset).Update("asset_title", "Renamed").Error)
		require.Equal(t, "disable", list("")[0].Get("action").String())
		rows = list(submissions)
		require.Equal(t, "Renamed", rows[0].Get("submission.title").String())
		require.Equal(t, "Renamed", rows[1].Get("submission.title").String())
		require.NoError(t, db.Delete(first).Error)
		rows = list(submissions)
		require.False(t, rows[1].Get("submission").Exists())
		require.Equal(t, first.VersionUID, rows[1].Get("versionUID").String())
		require.NoError(t, db.Model(asset).Update("brand_id", rnd.GenerateUID(entity.BrandUID)).Error)
		require.False(t, list(submissions)[0].Get("submission").Exists())
		require.NoError(t, db.Model(asset).Update("brand_id", brand.BrandUID).Error)
		require.True(t, list(submissions)[0].Get("submission.current").Bool())
		require.NoError(t, db.Delete(asset).Error)
		require.False(t, list(submissions)[0].Get("submission").Exists())
	})
	require.Equal(t, http.StatusBadRequest, call("PATCH", agentURL, `{"briefs":true}`).Code)
	replacement := registered(call("PATCH", agentURL, `{"assets":false}`))
	require.False(t, replacement.Briefs)
	require.NotEqual(t, a.ClientUID, replacement.ClientUID)
	require.ElementsMatch(t, []string{"mcp", "brands"}, strings.Fields(replacement.Scopes))
	require.True(t, entity.FindClientByUID(a.ClientUID).Disabled())
	grants, err := entity.FindClientGrants(a.ClientUID)
	require.NoError(t, err)
	require.Empty(t, grants)
	require.Equal(t, http.StatusNotFound, call("PATCH", agentURL, `{"assets":true}`).Code)
	t.Run("BriefsRequireExplicitOptInOnEveryRotation", func(t *testing.T) {
		original := registered(call("POST", path, body))
		require.False(t, original.Briefs)
		enabled := registered(call("PATCH", path+"/"+original.ClientUID, `{"assets":true,"briefs":true}`))
		require.True(t, enabled.Briefs)
		require.False(t, enabled.Download || enabled.Submit || enabled.Version)
		require.ElementsMatch(t, strings.Fields(original.Scopes), strings.Fields(enabled.Scopes))
		updated := registered(call("PATCH", path+"/"+enabled.ClientUID, `{"assets":true}`))
		require.False(t, updated.Briefs)
		require.True(t, entity.FindClientByUID(enabled.ClientUID).Disabled())
	})
	t.Run("MissingPolicyDeniesExistingAndNewGrants", func(t *testing.T) {
		// Only true legacy registrations may continue without a policy.
		p, err := entity.FindAgentPolicy(other.ClientUID)
		require.NoError(t, err)
		require.Nil(t, p)
		lost := registered(call("POST", path, body))
		key, _ := appTokens(t, app, conf, admin, lost.ClientUID, []string{"assets", "brands", "mcp"})
		session := mcpInitSession(t, app, key)
		q := testAuthorizeQuery(conf, lost.ClientUID)
		q.Set("scope", "mcp brands assets")
		pending := authorizeRequestID(t, app, q)
		require.NoError(t, entity.Db().Where("client_uid = ?", lost.ClientUID).Delete(&entity.AgentPolicy{}).Error)
		p, err = entity.FindAgentPolicy(lost.ClientUID)
		require.NoError(t, err)
		require.NotNil(t, p)
		require.True(t, p.Disabled)
		w := mcpPost(app, `{"jsonrpc":"2.0","id":37,"method":"tools/list"}`, key, session)
		require.Equal(t, http.StatusOK, w.Code)
		require.Empty(t, mcpResult(t, w.Body.String()).Get("result.tools").Array())
		w = mcpPost(app, `{"jsonrpc":"2.0","id":38,"method":"tools/call","params":{"name":"list_brands","arguments":{}}}`, key, session)
		require.Equal(t, http.StatusOK, w.Code)
		require.True(t, mcpResult(t, w.Body.String()).Get("result.isError").Bool())
		require.Equal(t, http.StatusForbidden, call("POST", "/api/v1/oauth/consent", `{"request":"`+pending+`"}`).Code)
	})
	opts.DisableMCP = true
	require.Equal(t, http.StatusForbidden, call("POST", path, body).Code)
	require.Equal(t, http.StatusNoContent, call("DELETE", path+"/"+replacement.ClientUID, "").Code)
	policy, err := entity.FindAgentPolicy(replacement.ClientUID)
	require.NoError(t, err)
	require.NotNil(t, policy)
	require.True(t, policy.Disabled)
	require.True(t, entity.FindClientByUID(replacement.ClientUID).Disabled())
}
