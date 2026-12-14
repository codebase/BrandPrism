package api

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/rnd"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

// TestAgentReviewFlow traverses OAuth consent and the actual JSON-RPC and
// managed asset handlers with multiple clients on a shared admin account.
func TestAgentReviewFlow(t *testing.T) {
	app, router, conf, _ := prepareAppTokenTest(t)
	Agents(router)
	UpdateAsset(router)
	GetAsset(router)
	opts := conf.Options()
	old := *opts
	st := conf.Settings()
	f, d := st.Features, st.Download
	t.Cleanup(func() { *opts = old; st.Features, st.Download = f, d })
	const site = "https://library.example.org"
	opts.SiteUrl = site + "/"
	opts.DisableMCP, opts.DisableSettings, opts.ReadOnly = false, false, false
	opts.OriginalsPath, opts.ImportPath, opts.StoragePath = t.TempDir(), t.TempDir(), t.TempDir()
	opts.UploadAllow = ""
	st.Features.Upload, st.Features.Edit, st.Features.Download = true, true, true
	st.Features.DisableAssetVersioning = false
	st.Download.Disabled, st.Download.Originals = false, true
	admin := AuthenticateAdmin(app, router)
	require.NotEmpty(t, admin)
	deleteSessionOnCleanup(t, admin)
	db := entity.Db()
	brand := entity.NewBrand("BrandPrism", rnd.GenerateUID(entity.BrandUID))
	brand.PrimaryColor, brand.SecondaryColor = "#101012", "#2048ED"
	brand.Typography = "System Sans"
	brand.Guidelines = "Keep clear space around the six Rails bars."
	other := entity.NewBrand("Other client", rnd.GenerateUID(entity.BrandUID))
	require.NoError(t, brand.Create())
	require.NoError(t, other.Create())
	t.Cleanup(func() { db.Unscoped().Delete(brand); db.Unscoped().Delete(other) })
	campaign := &entity.Campaign{BrandID: brand.BrandUID, CampaignName: "Homepage", Slug: "homepage"}
	require.NoError(t, db.Create(campaign).Error)
	t.Cleanup(func() { db.Unscoped().Delete(campaign) })
	owner := func(method, path string, data map[string]any, want int) gjson.Result {
		t.Helper()
		body, e := json.Marshal(data)
		require.NoError(t, e)
		req := httptest.NewRequest(method, site+"/api/v1/"+path, bytes.NewReader(body))
		header.SetAuthorization(req, admin)
		req.Header.Set(header.ContentType, "application/json")
		req.Header.Set(header.Origin, site)
		w := httptest.NewRecorder()
		app.ServeHTTP(w, req)
		require.Equal(t, want, w.Code, w.Body.String())
		return gjson.ParseBytes(w.Body.Bytes())
	}
	type agent struct{ id, token, session string }
	register := func(b *entity.Brand, allow bool, scopes ...string) agent {
		t.Helper()
		result := owner("POST", "agents", map[string]any{"name": "Creative review " + b.BrandSlug, "brandUID": b.BrandUID, "callback": testAppCallback, "assets": true, "download": allow, "submit": allow, "version": allow}, http.StatusCreated)
		id := result.Get("clientUID").String()
		require.NotEmpty(t, id)
		t.Cleanup(func() {
			entity.DeleteClientGrants(id)
			db.Where("client_uid = ?", id).Delete(&entity.AgentActivity{})
			db.Where("client_uid = ?", id).Delete(&entity.AgentPolicy{})
			db.Unscoped().Where("client_uid = ?", id).Delete(&entity.Client{})
		})
		if len(scopes) == 0 {
			scopes = []string{"assets", "brands", "mcp"}
		}
		token, _ := appTokens(t, app, conf, admin, id, scopes)
		return agent{id, token, mcpInitSession(t, app, token)}
	}
	designer := register(brand, true)
	outsider := register(other, true)
	reader := register(brand, false)
	peer := register(brand, true)
	limited := register(brand, true, "brands", "mcp")
	call := func(a agent, name string, args map[string]any) gjson.Result {
		t.Helper()
		return mcpCallTool(t, app, a.token, a.session, name, args)
	}
	deny := func(a agent, name string, args map[string]any) {
		t.Helper()
		params, e := json.Marshal(map[string]any{"name": name, "arguments": args})
		require.NoError(t, e)
		w := mcpPost(app, `{"jsonrpc":"2.0","id":7,"method":"tools/call","params":`+string(params)+`}`, a.token, a.session)
		if w.Code != http.StatusForbidden {
			require.Equal(t, http.StatusOK, w.Code)
			r := mcpResult(t, w.Body.String())
			require.True(t, r.Get("result.isError").Bool() || r.Get("error").Exists(), name)
			require.False(t, r.Get("result.structuredContent").Exists())
		}
	}
	list := func(a agent) string {
		w := mcpPost(app, `{"jsonrpc":"2.0","id":8,"method":"tools/list"}`, a.token, a.session)
		require.Equal(t, 200, w.Code)
		return mcpResult(t, w.Body.String()).Get("result.tools.#.name").Raw
	}
	require.Contains(t, list(designer), "create_asset_version")
	require.NotContains(t, list(reader), "download_asset")
	require.NotContains(t, list(reader), "upload_asset")
	require.NotContains(t, list(limited), "upload_asset")
	require.NotContains(t, list(limited), "download_asset")
	require.NotContains(t, list(designer), "search_media")
	require.Equal(t, brand.BrandUID, call(designer, "list_brands", map[string]any{}).Get("items.0.uid").String())
	require.EqualValues(t, 1, call(designer, "list_brands", map[string]any{}).Get("items.#").Int())
	kit := map[string]any{"brand_uid": brand.BrandUID}
	deny(outsider, "get_brand_kit", kit)
	brief := call(designer, "get_brand_kit", kit)
	require.Equal(t, brand.Guidelines, brief.Get("guidelines").String())
	require.Equal(t, campaign.CampaignUID, brief.Get("campaigns.0.uid").String())
	logo, e := os.ReadFile("../../assets/static/icons/logo.svg")
	require.NoError(t, e)
	hash := func(data []byte) string { h := sha256.Sum256(data); return hex.EncodeToString(h[:]) }
	encode := base64.StdEncoding.EncodeToString
	input := map[string]any{"file_name": "rails.svg", "title": "Rails", "campaign_uid": campaign.CampaignUID, "sha256": hash(logo), "data_base64": encode(logo)}
	deny(reader, "upload_asset", input)
	deny(limited, "upload_asset", input)
	disguised := []byte("<html><h1>This is not an image</h1></html>")
	deny(designer, "upload_asset", map[string]any{"file_name": "preview.png", "title": "Preview", "sha256": hash(disguised), "data_base64": encode(disguised)})
	deny(designer, "upload_asset", map[string]any{"file_name": "rails.jpg", "title": "Wrong extension", "sha256": hash(logo), "data_base64": encode(logo)})
	deny(outsider, "upload_asset", input)
	input["more"] = true
	input["data_base64"] = encode(logo[:13])
	first := call(designer, "upload_asset", input)
	require.NotEmpty(t, first.Get("upload_id").String())
	input["upload_id"] = first.Get("upload_id").String()
	input["offset"] = first.Get("next_offset").Int()
	input["more"] = false
	input["data_base64"] = encode(logo[13:])
	deny(outsider, "upload_asset", input)
	receipt := call(designer, "upload_asset", input)
	uid := receipt.Get("uid").String()
	require.Equal(t, "in_review", receipt.Get("approval_state").String())
	require.True(t, rnd.IsUID(uid, entity.AssetUID))
	t.Cleanup(func() {
		db.Unscoped().Where("asset_id = ?", uid).Delete(&entity.AssetVersion{})
		db.Where("asset_id = ?", uid).Delete(&entity.AssetEvent{})
		db.Unscoped().Where("asset_uid = ?", uid).Delete(&entity.Asset{})
	})
	deny(designer, "upload_asset", input)
	read := map[string]any{"uid": uid, "version_uid": receipt.Get("version_uid").String()}
	deny(designer, "download_asset", read)
	deny(designer, "get_asset", map[string]any{"uid": uid})
	second := append(logo, '\n')
	version := map[string]any{"uid": uid, "expected_version_uid": read["version_uid"], "file_name": "logo.svg", "sha256": hash(second), "data_base64": encode(second)}
	deny(outsider, "create_asset_version", version)
	deny(peer, "create_asset_version", version)
	require.NoError(t, db.Model(&entity.AssetVersion{}).Where("asset_id = ?", uid).Updates(map[string]any{
		"AIGenerated": true, "AIModel": "AI Power Grid · MOSS Image", "AIPrompt": "private brief",
	}).Error)
	detail := owner("GET", "assets/"+uid, nil, 200)
	require.False(t, detail.Get("CanShare").Bool())
	require.True(t, detail.Get("Versions.0.AIGenerated").Bool())
	require.Equal(t, "AI Power Grid · MOSS Image", detail.Get("Versions.0.AIModel").String())
	require.NotContains(t, detail.Raw, "private brief")
	// The granted MCP audience does not give access to the owner's REST session.
	req := httptest.NewRequest("GET", site+"/api/v1/assets/"+uid, nil)
	header.SetAuthorization(req, designer.token)
	w := httptest.NewRecorder()
	app.ServeHTTP(w, req)
	require.Contains(t, []int{http.StatusUnauthorized, http.StatusForbidden}, w.Code)
	deny(limited, "create_asset_version", version)
	st.Features.DisableAssetVersioning = true
	deny(designer, "create_asset_version", version)
	st.Features.DisableAssetVersioning = false
	revised := call(designer, "create_asset_version", version)
	require.EqualValues(t, 2, revised.Get("version").Int())
	deny(designer, "create_asset_version", version)
	owner("PUT", "assets/"+uid, map[string]any{"Version": 1, "ApprovalState": "approved"}, 409)
	owner("PUT", "assets/"+uid, map[string]any{"Version": 2, "ApprovalState": "approved", "License": "Use on the brand website only."}, 200)
	require.NoError(t, db.Model(brand).Update("logo_asset_id", uid).Error)
	require.Equal(t, uid, call(designer, "get_brand_kit", kit).Get("logo.uid").String())
	require.Contains(t, call(designer, "get_asset", map[string]any{"uid": uid}).Get("usage_terms").String(), "website")
	deny(designer, "download_asset", read)
	read["version_uid"] = revised.Get("version_uid").String()
	deny(outsider, "download_asset", read)
	deny(reader, "download_asset", read)
	deny(limited, "download_asset", read)
	deny(outsider, "get_asset", map[string]any{"uid": uid})
	require.EqualValues(t, 0, call(outsider, "search_assets", map[string]any{"brand_id": brand.BrandUID}).Get("items.#").Int())
	got := call(designer, "download_asset", read)
	require.Equal(t, hash(second), got.Get("sha256").String())
	require.Equal(t, encode(second), got.Get("data_base64").String())
	version["expected_version_uid"] = read["version_uid"]
	version["data_base64"], version["sha256"] = encode(logo), hash(logo)
	deny(designer, "create_asset_version", version)
	require.NoError(t, db.Model(&entity.Asset{}).Where("asset_uid = ?", uid).Update("expires_at", "2001-01-01").Error)
	deny(designer, "download_asset", read)
	var events []entity.AgentActivity
	require.NoError(t, db.Where("client_uid = ? AND asset_uid = ? AND outcome = ?", designer.id, uid, "allowed").Find(&events).Error)
	require.GreaterOrEqual(t, len(events), 4)
	require.NoError(t, db.Model(&entity.AgentPolicy{}).Where("client_uid = ?", designer.id).Update("disabled", true).Error)
	deny(designer, "get_brand_kit", kit)
}
