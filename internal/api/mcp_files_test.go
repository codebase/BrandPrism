package api

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"image"
	"image/png"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/mcp"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/rnd"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

func TestAgentReviewBatchKeyScope(t *testing.T) {
	const token = "00112233445566778899aabbccddeeff"
	in := mcp.AgentSubmission{ReviewBatch: token, ReviewOption: 1, CampaignUID: "spring", ExpectedBriefRevision: 2}
	grant := entity.Grant{ClientID: "studio", UserUID: "owner", GrantUID: "consent"}
	key := agentReviewBatchKey(in, &grant, "brand")
	require.Regexp(t, "^[a-f0-9]{64}$", key)
	in.ReviewOption = 4
	require.Equal(t, key, agentReviewBatchKey(in, &grant, "brand"))
	for _, change := range []func(*entity.Grant){
		func(g *entity.Grant) { g.ClientID = "another" },
		func(g *entity.Grant) { g.UserUID = "other" },
		func(g *entity.Grant) { g.GrantUID = "renewed" },
	} {
		other := grant
		change(&other)
		require.NotEqual(t, key, agentReviewBatchKey(in, &other, "brand"))
	}
	require.NotEqual(t, key, agentReviewBatchKey(in, &grant, "other"))
	for _, change := range []func(*mcp.AgentSubmission){
		func(s *mcp.AgentSubmission) { s.ReviewBatch = "f" + token[1:] },
		func(s *mcp.AgentSubmission) { s.CampaignUID = "winter" },
		func(s *mcp.AgentSubmission) { s.ExpectedKitRevision++ },
		func(s *mcp.AgentSubmission) { s.ExpectedBriefRevision++ },
		func(s *mcp.AgentSubmission) { s.Sources = []mcp.AgentSource{{UID: "asset", VersionUID: "version"}} },
	} {
		other := in
		change(&other)
		require.NotEqual(t, key, agentReviewBatchKey(other, &grant, "brand"))
	}
}

// TestAgentReviewFlow traverses OAuth consent and the actual JSON-RPC and
// managed asset handlers with multiple clients on a shared admin account.
func TestAgentReviewFlow(t *testing.T) {
	app, router, conf, _ := prepareAppTokenTest(t)
	Agents(router)
	DownloadAsset(router)
	UpdateAsset(router)
	GetAsset(router)
	SearchAssets(router)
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
	campaign := &entity.Campaign{BrandID: brand.BrandUID, CampaignName: "Homepage", Slug: "homepage", Brief: "Use the Rails mark.", ShareBrief: true}
	require.NoError(t, db.Create(campaign).Error)
	t.Cleanup(func() { db.Unscoped().Delete(campaign) })
	alternate := &entity.Campaign{BrandID: brand.BrandUID, CampaignName: "Store", Slug: "store", Brief: "For retail.", ShareBrief: true}
	require.NoError(t, db.Create(alternate).Error)
	t.Cleanup(func() { db.Unscoped().Delete(alternate) })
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
		result := owner("POST", "agents", map[string]any{"name": "Creative review " + b.BrandSlug, "brandUID": b.BrandUID, "callback": testAppCallback, "assets": true, "briefs": allow && len(scopes) == 0, "download": allow, "submit": allow, "version": allow}, http.StatusCreated)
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
	require.Contains(t, list(designer), "preview_asset")
	require.NotContains(t, list(reader), "preview_asset")
	require.NotContains(t, list(limited), "preview_asset")
	const status = "get_submission_status"
	setAccess := func(uid, delivery, startsAt string) {
		t.Helper()
		require.NoError(t, db.Model(&entity.Asset{}).Where("asset_uid = ?", uid).
			Updates(map[string]any{"delivery": delivery, "starts_at": startsAt}).Error)
	}
	require.Contains(t, list(designer), status)
	require.NotContains(t, list(reader), status)
	require.NotContains(t, list(limited), status)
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
	require.Contains(t, brief.Get("campaigns.#.uid").Raw, campaign.CampaignUID)
	require.NotContains(t, brief.Raw, campaign.Brief)
	briefArgs := map[string]any{"campaign_uid": campaign.CampaignUID}
	sharedBrief := call(designer, "get_campaign_brief", briefArgs)
	require.EqualValues(t, 1, sharedBrief.Get("revision").Uint())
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
	input["expected_kit_revision"] = brief.Get("revision").Uint()
	input["expected_brief_revision"] = sharedBrief.Get("revision").Uint()
	input["more"] = true
	input["data_base64"] = encode(logo[:13])
	first := call(designer, "upload_asset", input)
	require.NotEmpty(t, first.Get("upload_id").String())
	input["upload_id"] = first.Get("upload_id").String()
	input["offset"] = first.Get("next_offset").Int()
	input["more"] = false
	input["data_base64"] = encode(logo[13:])
	deny(outsider, "upload_asset", input)
	// An edit after the first chunk invalidates the transfer, even when
	// the updated instructions are also shared with the agent.
	require.NoError(t, db.Model(campaign).Updates(map[string]any{"revision": 2, "brief": "Use Rails on white."}).Error)
	deny(designer, "upload_asset", input)
	var saved int64
	require.NoError(t, db.Model(&entity.Asset{}).Where("brand_id = ?", brand.BrandUID).Count(&saved).Error)
	require.Zero(t, saved)
	delete(input, "upload_id")
	delete(input, "offset")
	input["expected_brief_revision"] = call(designer, "get_campaign_brief", briefArgs).Get("revision").Uint()
	input["data_base64"] = encode(logo)
	require.NoError(t, db.Model(campaign).Update("share_brief", false).Error)
	deny(designer, "upload_asset", input)
	require.NoError(t, db.Model(campaign).Update("share_brief", true).Error)
	t.Run("ReviewBatch", func(t *testing.T) {
		const token = "0123456789abcdef0123456789abcdef"
		var buf bytes.Buffer
		require.NoError(t, png.Encode(&buf, image.NewNRGBA(image.Rect(0, 0, 4, 4))))
		option := map[string]any{"file_name": "design.png", "ai_model": "Studio", "review_batch": token,
			"review_option": 1, "campaign_uid": campaign.CampaignUID, "expected_brief_revision": 2,
			"sha256": hash(buf.Bytes()), "data_base64": encode(buf.Bytes())}
		for _, denied := range []agent{reader, limited, outsider} {
			deny(denied, "upload_asset", option)
		}
		bad := maps.Clone(option)
		bad["sha256"], bad["data_base64"] = hash(logo), encode(logo)
		deny(designer, "upload_asset", bad)
		bad["file_name"] = "logo.svg"
		deny(designer, "upload_asset", bad)
		bad = maps.Clone(option)
		bad["expected_brief_revision"] = 1
		deny(designer, "upload_asset", bad)

		submit := func(who agent, args map[string]any) entity.AssetVersion {
			t.Helper()
			result := call(who, "upload_asset", args)
			id := result.Get("uid").String()
			require.True(t, rnd.IsUID(id, entity.AssetUID))
			t.Cleanup(func() {
				db.Where("asset_id = ?", id).Delete(&entity.AssetVersion{})
				db.Where("asset_id = ?", id).Delete(&entity.AssetEvent{})
				db.Unscoped().Where("asset_uid = ?", id).Delete(&entity.Asset{})
			})
			require.Equal(t, "in_review", result.Get("approval_state").String())
			var v entity.AssetVersion
			require.NoError(t, db.Where("asset_id = ? AND version_uid = ?", id, result.Get("version_uid").String()).Take(&v).Error)
			model, _ := args["ai_model"].(string)
			require.Equal(t, model != "", v.AIGenerated)
			require.Equal(t, model, v.AIModel)
			require.Empty(t, v.AIPrompt)
			require.Empty(t, v.SourceVersionID)
			if v.ReviewBatchKey != nil {
				require.Regexp(t, "^[0-9a-f]{64}$", *v.ReviewBatchKey)
				detail := owner("GET", "assets/"+id, nil, 200)
				for _, value := range []string{token, *v.ReviewBatchKey} {
					require.NotContains(t, result.Raw, value)
					require.NotContains(t, detail.Raw, value)
				}
				for _, field := range []string{"ReviewBatchKey", "ReviewOption", "ReviewBrandID", "ReviewCampaignID"} {
					require.False(t, detail.Get("Versions.0."+field).Exists())
				}
			}
			return v
		}
		first := submit(designer, option)
		require.NotNil(t, first.ReviewBatchKey)
		require.EqualValues(t, 1, first.ReviewOption)
		require.Equal(t, brand.BrandUID, first.ReviewBrandID)
		require.Equal(t, campaign.CampaignUID, first.ReviewCampaignID)
		deny(peer, status, map[string]any{"uid": first.AssetID, "version_uid": first.VersionUID})

		// The unique index is the final arbiter even for a retry after a lost receipt.
		stored := func() int {
			dirs, err := os.ReadDir(filepath.Join(opts.StoragePath, "managed-assets"))
			require.NoError(t, err)
			return len(dirs)
		}
		before := stored()
		deny(designer, "upload_asset", option)
		require.Equal(t, before, stored())
		var count int64
		require.NoError(t, db.Model(&entity.Asset{}).Where("brand_id = ?", brand.BrandUID).Count(&count).Error)
		require.EqualValues(t, 1, count)

		option["review_option"] = 4
		option["review_anchor"] = rnd.GenerateUID(entity.AssetVersionUID)
		deny(designer, "upload_asset", option)
		option["review_anchor"] = first.VersionUID
		deny(peer, "upload_asset", option)
		bad = maps.Clone(option)
		bad["review_batch"] = "a" + token[1:]
		deny(designer, "upload_asset", bad)
		setAccess(first.AssetID, entity.AssetDeliveryTeamOnly, "")
		deny(designer, "upload_asset", option)
		setAccess(first.AssetID, "", "2099-01-01")
		deny(designer, "upload_asset", option)
		setAccess(first.AssetID, entity.AssetDeliveryNoLinks, assetDate())
		require.Equal(t, before, stored())
		last := submit(designer, option)
		delete(option, "review_anchor")
		require.NotEqual(t, first.AssetID, last.AssetID)
		require.Equal(t, first.ReviewBatchKey, last.ReviewBatchKey)
		require.EqualValues(t, 4, last.ReviewOption)
		for _, who := range []agent{designer, peer} {
			args := maps.Clone(option)
			if who == designer {
				args["campaign_uid"], args["expected_brief_revision"] = alternate.CampaignUID, 1
			}
			otherOption := submit(who, args)
			require.NotNil(t, otherOption.ReviewBatchKey)
			require.NotEqual(t, last.ReviewBatchKey, otherOption.ReviewBatchKey)
		}
		delete(option, "review_batch")
		delete(option, "review_option")
		delete(option, "expected_brief_revision")
		for range 2 {
			plain := submit(designer, option)
			require.Nil(t, plain.ReviewBatchKey)
			require.Zero(t, plain.ReviewOption)
			require.Empty(t, plain.ReviewBrandID)
			require.Empty(t, plain.ReviewCampaignID)
			require.EqualValues(t, 1, plain.KitRevision)
			require.False(t, plain.KitPinned)
			require.Zero(t, plain.BriefRevision)
			require.Empty(t, plain.BriefCampaignID)
			require.False(t, owner("GET", "assets/"+plain.AssetID, nil, 200).Get("Submission.Revisions.BriefRevision").Exists())
		}
		t.Run("FolderImport", func(t *testing.T) {
			var pic bytes.Buffer
			require.NoError(t, png.Encode(&pic, image.NewGray(image.Rect(0, 0, 12, 9))))
			args := map[string]any{"file_name": "photo.png", "import_path": "Launch/Print/photo.png",
				"sha256": hash(pic.Bytes()), "data_base64": encode(pic.Bytes()), "expected_kit_revision": 1}
			for _, unsafe := range []string{"../photo.png", "Images/other.png", "/photo.png", "C:/photo.png", "x//photo.png", ".hidden/photo.png"} {
				bad := maps.Clone(args)
				bad["import_path"] = unsafe
				deny(designer, "upload_asset", bad)
			}
			original := submit(designer, args)
			require.Equal(t, "Launch/Print/photo.png", entity.FindAsset(original.AssetID).AssetCaption)
			args["import_path"] = "Another/photo.png"
			existing := call(designer, "upload_asset", args)
			require.True(t, existing.Get("duplicate").Bool())
			require.Equal(t, original.AssetID, existing.Get("uid").String())
			require.NotEqual(t, original.AssetID, submit(peer, args).AssetID)
			owner("PUT", "assets/"+original.AssetID, map[string]any{"Version": 1, "ApprovalState": "approved"}, 200)
			require.Equal(t, "approved", call(designer, "upload_asset", args).Get("approval_state").String())
			setAccess(original.AssetID, entity.AssetDeliveryTeamOnly, "")
			require.NotEqual(t, original.AssetID, submit(designer, args).AssetID)
			args["campaign_uid"] = campaign.CampaignUID
			require.NotEqual(t, original.AssetID, submit(designer, args).AssetID)
		})
		t.Run("StoreZIP", func(t *testing.T) {
			old := opts.UploadArchives
			defer func() { opts.UploadArchives = old }()
			var archive bytes.Buffer
			writer := zip.NewWriter(&archive)
			file, err := writer.Create("Brand/rails.svg")
			require.NoError(t, err)
			_, err = file.Write(logo)
			require.NoError(t, err)
			require.NoError(t, writer.Close())
			args := map[string]any{"file_name": "kit.zip", "import_path": "kit.zip",
				"sha256": hash(archive.Bytes()), "data_base64": encode(archive.Bytes())}
			opts.UploadArchives = false
			deny(designer, "upload_asset", args)
			opts.UploadArchives = true
			deny(reader, "upload_asset", args)
			stored := submit(designer, args)
			require.Equal(t, entity.AssetTypeArchive, stored.AssetType)
			require.Equal(t, hash(archive.Bytes()), stored.FileHash)
			delete(args, "import_path")
			deny(designer, "upload_asset", args)
		})
		t.Run("Preview", func(t *testing.T) {
			const name = "preview_asset"
			var src bytes.Buffer
			require.NoError(t, png.Encode(&src, image.NewGray(image.Rect(0, 0, 320, 160))))
			args := maps.Clone(option)
			args["title"], args["sha256"], args["data_base64"] = "Coastal skyline", hash(src.Bytes()), encode(src.Bytes())
			v := submit(designer, args)
			read := map[string]any{"uid": v.AssetID, "version_uid": v.VersionUID}
			deny(designer, name, read)
			owner("PUT", "assets/"+v.AssetID, map[string]any{"Version": 1, "ApprovalState": "approved"}, 200)
			result := call(reader, "search_assets", map[string]any{"visual_query": "beach"})
			require.Equal(t, v.AssetID, result.Get("items.0.uid").String())
			require.Equal(t, v.VersionUID, result.Get("items.0.current_version_uid").String())
			for _, noAccess := range []agent{reader, limited, outsider} {
				deny(noAccess, name, read)
			}
			deny(designer, name, map[string]any{"uid": v.AssetID, "version_uid": first.VersionUID})
			setAccess(v.AssetID, entity.AssetDeliveryNoLinks, assetDate())
			params, err := json.Marshal(map[string]any{"name": name, "arguments": read})
			require.NoError(t, err)
			w := mcpPost(app, `{"jsonrpc":"2.0","id":80,"method":"tools/call","params":`+string(params)+`}`, designer.token, designer.session)
			require.Equal(t, http.StatusOK, w.Code)
			preview := mcpResult(t, w.Body.String()).Get("result")
			require.Equal(t, "image", preview.Get("content.0.type").String(), preview.Raw)
			require.Equal(t, "image/png", preview.Get("content.0.mimeType").String())
			require.Equal(t, "black", preview.Get("structuredContent.dominant_color").String())
			require.NotContains(t, preview.Raw, v.FileHash)
			require.NotContains(t, preview.Raw, v.FileName)
			data, err := base64.StdEncoding.DecodeString(preview.Get("content.0.data").String())
			require.NoError(t, err)
			require.NotEqual(t, src.Bytes(), data)
			cfg, err := png.DecodeConfig(bytes.NewReader(data))
			require.NoError(t, err)
			require.Equal(t, 128, cfg.Width)
			require.Equal(t, 64, cfg.Height)
			// The cached thumbnail still requires live rights and download permission.
			st.Download.Originals = false
			deny(designer, name, read)
			st.Download.Originals = true
			setAccess(v.AssetID, entity.AssetDeliveryTeamOnly, "")
			deny(designer, name, read)
			setAccess(v.AssetID, "", "2099-01-01")
			deny(designer, name, read)
		})
	})
	input["more"], input["data_base64"] = true, encode(logo[:13])
	first = call(designer, "upload_asset", input)
	input["upload_id"], input["offset"] = first.Get("upload_id").String(), first.Get("next_offset").Int()
	input["more"], input["data_base64"] = false, encode(logo[13:])
	require.NoError(t, db.Model(brand).Update("revision", 2).Error)
	deny(designer, "upload_asset", input)
	delete(input, "upload_id")
	delete(input, "offset")
	input["expected_kit_revision"] = call(designer, "get_brand_kit", kit).Get("revision").Uint()
	input["more"], input["data_base64"] = true, encode(logo[:13])
	first = call(designer, "upload_asset", input)
	input["upload_id"], input["offset"] = first.Get("upload_id").String(), first.Get("next_offset").Int()
	input["more"], input["data_base64"] = false, encode(logo[13:])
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
	pending := call(designer, status, read)
	require.Equal(t, "in_review", pending.Get("approval_state").String())
	require.Equal(t, uid, pending.Get("uid").String())
	require.True(t, pending.Get("can_revise").Bool())
	require.False(t, pending.Get("feedback").Exists())
	for _, denied := range []agent{outsider, reader, peer, limited} {
		deny(denied, status, read)
	}
	deny(designer, status, map[string]any{"uid": uid})
	deny(designer, status, map[string]any{"uid": uid, "version_uid": rnd.GenerateUID(entity.AssetVersionUID)})
	deny(designer, "download_asset", read)
	deny(designer, "get_asset", map[string]any{"uid": uid})
	second := append(logo, '\n')
	version := map[string]any{"uid": uid, "expected_version_uid": read["version_uid"], "file_name": "logo.svg", "sha256": hash(second), "data_base64": encode(second)}
	deny(outsider, "create_asset_version", version)
	deny(peer, "create_asset_version", version)
	// Commit must recheck current rights after a multi-part upload has started.
	transfer := maps.Clone(version)
	transfer["more"], transfer["data_base64"] = true, encode(second[:13])
	part := call(designer, "create_asset_version", transfer)
	transfer["upload_id"], transfer["offset"] = part.Get("upload_id").String(), part.Get("next_offset").Int()
	transfer["more"], transfer["data_base64"] = false, encode(second[13:])
	setAccess(uid, entity.AssetDeliveryTeamOnly, "")
	deny(designer, "create_asset_version", transfer)
	deny(designer, status, read)
	require.False(t, owner("GET", "assets/"+uid, nil, 200).Get("ReviewAgent").Exists())
	setAccess(uid, "", "2099-01-01")
	deny(designer, "create_asset_version", version)
	deny(designer, status, read)
	setAccess(uid, entity.AssetDeliveryNoLinks, assetDate())
	require.NoError(t, db.Model(&entity.AssetVersion{}).Where("asset_id = ?", uid).Updates(map[string]any{
		"AIGenerated": true, "AIModel": "AI Power Grid · MOSS Image", "AIPrompt": "private brief",
	}).Error)
	detail := owner("GET", "assets/"+uid, nil, 200)
	require.False(t, detail.Get("CanShare").Bool())
	require.True(t, detail.Get("Versions.0.AIGenerated").Bool())
	require.Equal(t, "AI Power Grid · MOSS Image", detail.Get("Versions.0.AIModel").String())
	require.NotContains(t, detail.Raw, "private brief")
	require.Equal(t, "Creative review "+brand.BrandSlug, detail.Get("ReviewAgent").String())
	require.Equal(t, detail.Get("ReviewAgent").String(), detail.Get("Submission.Agent").String())
	require.Equal(t, "AI Power Grid · MOSS Image", detail.Get("Submission.AIModel").String())
	require.Equal(t, detail.Get("ReviewAgent").String(), detail.Get("Versions.0.SubmittedByAgent").String())
	require.NotContains(t, detail.Raw, designer.id)
	require.False(t, detail.Get("ReferencesChanged").Exists())
	require.True(t, detail.Get("Submission.Revisions.KitPinned").Bool())
	require.EqualValues(t, 2, detail.Get("Submission.Revisions.KitRevision").Uint())
	require.EqualValues(t, 2, detail.Get("Submission.Revisions.BriefRevision").Uint())
	require.False(t, detail.Get("Versions.0.KitRevision").Exists())
	require.NotContains(t, detail.Raw, "BriefCampaignID")
	require.NotContains(t, detail.Raw, "Use Rails on white.")
	require.NotContains(t, receipt.Raw, "revision")
	// Reviewers see who submitted this revision without receiving the version list,
	// private prompt, grant or client ID. Contributors and scoped sessions do not.
	var current entity.Asset
	require.NoError(t, db.Where("asset_uid = ?", uid).Take(&current).Error)
	actor := entity.UserFixtures.Get("bob")
	actor.UserRole = acl.RoleReviewer.String()
	reviewer := entity.NewSession(3600, 0).SetUser(&actor)
	reviewerView := assetResponse{Asset: current}
	require.NoError(t, describeSubmissions(db, reviewer, &reviewerView))
	require.Equal(t, &assetSubmission{Agent: "Creative review " + brand.BrandSlug, AIModel: "AI Power Grid · MOSS Image",
		Revisions: &entity.SubmissionRevisions{KitRevision: 2, KitPinned: true, BriefRevision: 2}}, reviewerView.Submission)
	require.Empty(t, reviewerView.Versions)
	require.NoError(t, db.Model(campaign).Update("revision", 3).Error)
	changed := owner("GET", "assets/"+uid, nil, 200)
	require.True(t, changed.Get("Submission.Revisions.BriefChanged").Bool())
	require.False(t, changed.Get("Submission.Revisions.KitChanged").Bool())
	require.True(t, changed.Get("ReferencesChanged").Bool())
	require.Equal(t, "in_review", changed.Get("ApprovalState").String())
	page := owner("GET", "assets?brand_id="+brand.BrandUID, nil, 200)
	require.True(t, page.Get("0.ReferencesChanged").Bool())
	require.NotContains(t, page.Raw, "Submission")
	require.NotContains(t, page.Raw, "BriefRevision")
	require.NoError(t, db.Model(brand).Update("revision", 3).Error)
	hidden := func(s *entity.Session, a entity.Asset) {
		t.Helper()
		result := assetResponse{Asset: a}
		require.NoError(t, describeSubmissions(db, s, &result))
		require.Nil(t, result.Submission)
		if !submissionReviewer(s) {
			page := []assetResponse{result}
			require.NoError(t, markChangedSubmissions(db, s, page))
			require.False(t, page[0].ReferencesChanged)
		}
	}
	unrelated := current
	unrelated.BrandID = other.BrandUID
	hidden(reviewer, unrelated)
	replaced := current
	replaced.VersionUID = rnd.GenerateUID(entity.AssetVersionUID)
	hidden(reviewer, replaced)
	hidden(entity.NewSession(3600, 0).SetUser(&actor).SetScope("assets"), current)
	actor.UserRole = acl.RoleContributor.String()
	hidden(entity.NewSession(3600, 0).SetUser(&actor), current)
	decision := map[string]any{"Version": 1, "ApprovalState": "rejected", "ChangeNote": "Internal decision."}
	owner("PUT", "assets/"+uid, decision, 200)
	rejected := call(designer, status, read)
	require.Equal(t, "rejected", rejected.Get("approval_state").String())
	require.True(t, rejected.Get("can_revise").Bool())
	require.NotContains(t, rejected.Raw, "Internal decision")
	require.False(t, rejected.Get("feedback").Exists())
	owner("PUT", "assets/"+uid, map[string]any{"Version": 1, "ApprovalState": "in_review"}, 200)
	decision["ShareWithAgent"] = true
	decision["ReviewVersionUID"] = rnd.GenerateUID(entity.AssetVersionUID)
	owner("PUT", "assets/"+uid, decision, 409)
	decision["ReviewVersionUID"] = read["version_uid"]
	decision["ChangeNote"] = "   "
	owner("PUT", "assets/"+uid, decision, 400)
	decision["ChangeNote"] = "Increase the clear space around the logo."
	decision["ApprovalState"] = "draft"
	owner("PUT", "assets/"+uid, decision, 400)
	decision["ApprovalState"] = "rejected"
	decision["BrandID"] = brand.BrandUID
	owner("PUT", "assets/"+uid, decision, 400)
	delete(decision, "BrandID")
	shared := owner("PUT", "assets/"+uid, decision, 200)
	require.True(t, shared.Get("History.0.SharedWithAgent").Bool())
	require.NotContains(t, shared.Raw, designer.id)
	reply := call(designer, status, read)
	require.Equal(t, decision["ChangeNote"], reply.Get("feedback").String())
	require.NotContains(t, reply.Raw, "private brief")
	require.NotContains(t, reply.Raw, "Internal decision")
	require.NotContains(t, reply.Raw, "rails.svg")
	deny(peer, status, read)
	// A later private decision on the same version supersedes shared feedback.
	owner("PUT", "assets/"+uid, map[string]any{"Version": 1, "ApprovalState": "in_review"}, 200)
	owner("PUT", "assets/"+uid, map[string]any{"Version": 1, "ApprovalState": "rejected", "ChangeNote": "Private."}, 200)
	require.False(t, call(designer, status, read).Get("feedback").Exists())
	// The granted MCP audience does not give access to the owner's REST session.
	req := httptest.NewRequest("GET", site+"/api/v1/assets/"+uid, nil)
	header.SetAuthorization(req, designer.token)
	w := httptest.NewRecorder()
	app.ServeHTTP(w, req)
	require.Contains(t, []int{http.StatusUnauthorized, http.StatusForbidden}, w.Code)
	deny(limited, "create_asset_version", version)
	st.Features.DisableAssetVersioning = true
	require.False(t, call(designer, status, read).Get("can_revise").Bool())
	deny(designer, "create_asset_version", version)
	st.Features.DisableAssetVersioning = false
	// A revision cannot use the shared brief of another campaign, even
	// within the same brand, or proceed against a superseded brief.
	version["campaign_uid"], version["expected_brief_revision"] = alternate.CampaignUID, 1
	deny(designer, "create_asset_version", version)
	version["campaign_uid"] = campaign.CampaignUID
	deny(designer, "create_asset_version", version)
	version["expected_brief_revision"] = call(designer, "get_campaign_brief", briefArgs).Get("revision").Uint()
	version["expected_kit_revision"] = input["expected_kit_revision"]
	deny(designer, "create_asset_version", version)
	version["expected_kit_revision"] = call(designer, "get_brand_kit", kit).Get("revision").Uint()
	revised := call(designer, "create_asset_version", version)
	require.EqualValues(t, 2, revised.Get("version").Int())
	history := owner("GET", "assets/"+uid, nil, 200)
	require.False(t, history.Get("ReferencesChanged").Exists())
	require.EqualValues(t, 3, history.Get("Versions.0.Revisions.KitRevision").Uint())
	require.EqualValues(t, 3, history.Get("Versions.0.Revisions.BriefRevision").Uint())
	require.EqualValues(t, 2, history.Get("Versions.1.Revisions.KitRevision").Uint())
	require.EqualValues(t, 2, history.Get("Versions.1.Revisions.BriefRevision").Uint())
	require.True(t, history.Get("Versions.1.Revisions.KitChanged").Bool())
	require.True(t, history.Get("Versions.1.Revisions.BriefChanged").Bool())
	require.Equal(t, revised.Get("version_uid").String(), history.Get("Versions.0.UID").String())
	for _, field := range []string{"Submission.Agent", "Versions.0.SubmittedByAgent", "Versions.1.SubmittedByAgent"} {
		require.Equal(t, "Creative review "+brand.BrandSlug, history.Get(field).String())
	}
	deny(designer, status, read)
	decision["Version"] = 2
	owner("PUT", "assets/"+uid, decision, 409)
	deny(designer, "create_asset_version", version)
	owner("PUT", "assets/"+uid, map[string]any{"Version": 1, "ApprovalState": "approved"}, 409)
	owner("PUT", "assets/"+uid, map[string]any{"Version": 2, "ApprovalState": "in_review", "License": "Use on the brand website only."}, 200)
	decision["ReviewVersionUID"] = revised.Get("version_uid").String()
	decision["ApprovalState"] = "approved"
	decision["ChangeNote"] = "Clear space looks good."
	owner("PUT", "assets/"+uid, decision, 200)
	require.NoError(t, db.Model(brand).Update("logo_asset_id", uid).Error)
	require.Equal(t, uid, call(designer, "get_brand_kit", kit).Get("logo.uid").String())
	require.Contains(t, call(designer, "get_asset", map[string]any{"uid": uid}).Get("usage_terms").String(), "website")
	deny(designer, "download_asset", read)
	read["version_uid"] = revised.Get("version_uid").String()
	deny(designer, "preview_asset", read) // Never render active SVG content.
	accepted := call(designer, status, read)
	require.Equal(t, "approved", accepted.Get("approval_state").String())
	require.NoError(t, db.Model(brand).Update("revision", 4).Error)
	approved := owner("GET", "assets/"+uid, nil, 200)
	require.True(t, approved.Get("ReferencesChanged").Bool())
	require.True(t, approved.Get("Submission.Revisions.KitChanged").Bool())
	require.False(t, approved.Get("Submission.Revisions.BriefChanged").Bool())
	require.Equal(t, "approved", approved.Get("ApprovalState").String())
	require.False(t, accepted.Get("can_revise").Bool())
	require.Equal(t, decision["ChangeNote"], accepted.Get("feedback").String())
	// A download audit entry is not a new review decision.
	owner("GET", "assets/"+uid+"/download", nil, 200)
	require.Equal(t, decision["ChangeNote"], call(designer, status, read).Get("feedback").String())
	deny(peer, status, read)
	deny(outsider, "download_asset", read)
	deny(reader, "download_asset", read)
	deny(limited, "download_asset", read)
	deny(outsider, "get_asset", map[string]any{"uid": uid})
	require.EqualValues(t, 0, call(outsider, "search_assets", map[string]any{"brand_id": brand.BrandUID}).Get("items.#").Int())
	got := call(designer, "download_asset", read)
	require.Equal(t, hash(second), got.Get("sha256").String())
	require.Equal(t, encode(second), got.Get("data_base64").String())
	t.Run("DeclaredSources", func(t *testing.T) {
		// The actual OAuth download above returned revision 2. A previous
		// approval, the wrong brand, or a revoked delivery rule cannot be used.
		src := []map[string]any{maps.Clone(read)}
		fields := map[string]any{"file_name": "proposal.svg", "title": "Proposal", "data_base64": encode(logo), "sha256": hash(logo), "sources": src}
		deny(outsider, "upload_asset", fields)
		src[0]["version_uid"] = receipt.Get("version_uid").String()
		deny(designer, "upload_asset", fields)
		src[0]["version_uid"] = read["version_uid"]
		st.Download.Originals = false
		deny(designer, "upload_asset", fields)
		st.Download.Originals = true

		// Revoking the input while the transfer is active must leave no draft.
		fields["data_base64"], fields["more"] = encode(logo[:13]), true
		start := call(designer, "upload_asset", fields)
		fields["upload_id"], fields["offset"] = start.Get("upload_id").String(), 13
		fields["data_base64"], fields["more"] = encode(logo[13:]), false
		setAccess(uid, entity.AssetDeliveryTeamOnly, "")
		deny(designer, "upload_asset", fields)
		delete(fields, "upload_id")
		delete(fields, "offset")
		fields["data_base64"] = encode(logo)
		setAccess(uid, "", "2099-01-01")
		deny(designer, "upload_asset", fields)
		var pins int64
		require.NoError(t, db.Model(&entity.AssetVersionSource{}).Where("source_asset_uid = ?", uid).Count(&pins).Error)
		require.Zero(t, pins)
		setAccess(uid, entity.AssetDeliveryNoLinks, "")
		source := db.Model(&entity.Asset{}).Where("asset_uid = ?", uid)
		require.NoError(t, source.Update("credit_line", "Credit Rails").Error)
		t.Cleanup(func() {
			db.Model(&entity.Asset{}).Where("asset_uid = ?", uid).Updates(entity.Values{"credit_line": "", "brand_id": brand.BrandUID, "delivery": ""})
			db.Where("source_asset_uid = ?", uid).Delete(&entity.AssetVersionSource{})
		})
		proof := call(designer, "upload_asset", fields)
		id := proof.Get("uid").String()
		require.True(t, rnd.IsUID(id, entity.AssetUID))
		t.Cleanup(func() {
			db.Where("asset_id = ?", id).Delete(&entity.AssetVersion{})
			db.Where("asset_id = ?", id).Delete(&entity.AssetEvent{})
			db.Unscoped().Where("asset_uid = ?", id).Delete(&entity.Asset{})
		})
		check := func() gjson.Result { return owner("GET", "assets/"+id, nil, 200) }
		const ref = "Versions.0.Sources.0"
		pin := check().Get(ref)
		require.Equal(t, "approved", pin.Get("Status").String())
		require.Equal(t, uid, pin.Get("UID").String())
		require.Equal(t, read["version_uid"], pin.Get("VersionUID").String())
		require.EqualValues(t, 2, pin.Get("Version").Int())
		require.Equal(t, "Credit Rails", pin.Get("Attribution").String())
		// A reviewer without access to the submitting user's history gets
		// the current declaration. A contributor gets no declaration at all.
		asRole := func(role acl.Role) assetResponse {
			t.Helper()
			u := entity.UserFixtures.Get("bob")
			u.UserRole = role.String()
			s := entity.NewSession(3600, 0).SetUser(&u)
			var a entity.Asset
			require.NoError(t, db.Where("asset_uid = ?", id).Take(&a).Error)
			item := describeAsset(a, s)
			require.NoError(t, describeSubmissions(db, s, &item))
			require.Empty(t, item.Versions)
			return item
		}
		review := asRole(acl.RoleReviewer)
		require.NotNil(t, review.Submission)
		require.Len(t, review.Submission.Sources, 1)
		require.Equal(t, uid, review.Submission.Sources[0].UID)
		require.Nil(t, asRole(acl.RoleContributor).Submission)
		require.NoError(t, source.Update("expires_at", "2000-01-01").Error)
		expired := asRole(acl.RoleReviewer)
		require.NotNil(t, expired.Submission)
		require.Equal(t, []entity.AssetSourceInfo{{Status: "unavailable"}}, expired.Submission.Sources)
		require.NoError(t, source.Update("expires_at", "").Error)
		require.NotContains(t, proof.Raw, uid)
		require.NotContains(t, check().Raw, "TermsHash")
		require.NotContains(t, call(designer, status, map[string]any{"uid": id, "version_uid": proof.Get("version_uid").String()}).Raw, uid)
		require.NoError(t, source.Update("credit_line", "Different terms").Error)
		require.Equal(t, "changed", check().Get(ref+".Status").String())
		require.False(t, check().Get(ref+".Attribution").Exists())
		require.NoError(t, source.Update("brand_id", other.BrandUID).Error)
		hidden := check()
		require.JSONEq(t, `{"Status":"unavailable"}`, hidden.Get(ref).Raw)
		require.NotContains(t, hidden.Raw, uid)
		require.NoError(t, db.Model(&entity.Asset{}).Where("asset_uid = ?", uid).Update("brand_id", brand.BrandUID).Error)

		// Revisions have independent sources. An agent cannot pass off
		// a pending proposal as an approved source for another submission.
		pending := maps.Clone(fields)
		pending["sources"] = []map[string]any{{"uid": id, "version_uid": proof.Get("version_uid").String()}}
		deny(designer, "upload_asset", pending)
		rev := map[string]any{"file_name": "new.svg", "uid": id, "expected_version_uid": proof.Get("version_uid").String(),
			"data_base64": encode(second), "sha256": hash(second), "sources": src}
		call(designer, "create_asset_version", rev)
		history := check()
		require.Equal(t, "approved", history.Get(ref+".Status").String())
		require.Equal(t, "Different terms", history.Get(ref+".Attribution").String())
		require.Equal(t, "changed", history.Get("Versions.1.Sources.0.Status").String())
		rev["expected_version_uid"] = history.Get("VersionUID").String()
		rev["data_base64"], rev["sha256"] = encode(logo), hash(logo)
		delete(rev, "sources")
		call(designer, "create_asset_version", rev)
		history = check()
		require.False(t, history.Get("Versions.0.Sources").Exists())
		require.False(t, history.Get("Submission.Sources").Exists())
		require.Equal(t, "approved", history.Get("Versions.1.Sources.0.Status").String())
		require.Equal(t, "changed", history.Get("Versions.2.Sources.0.Status").String())
		require.Empty(t, asRole(acl.RoleReviewer).Submission.Sources)
	})
	remainder := maps.Clone(read)
	remainder["offset"] = 1
	setAccess(uid, "", "2099-01-01")
	deny(designer, "download_asset", remainder)
	deny(designer, status, read)
	setAccess(uid, entity.AssetDeliveryTeamOnly, "")
	deny(designer, "download_asset", remainder)
	deny(designer, status, read)
	// A new grant retains the same agent's receipt, subject to current
	// delivery rules, but cannot recover feedback sent to its predecessor.
	designer.token, _ = appTokens(t, app, conf, admin, designer.id, []string{"assets", "brands", "mcp"})
	designer.session = mcpInitSession(t, app, designer.token)
	deny(designer, "download_asset", remainder)
	deny(designer, status, read)
	setAccess(uid, entity.AssetDeliveryNoLinks, assetDate())
	require.False(t, call(designer, status, read).Get("feedback").Exists())
	require.Equal(t, encode(second[1:]), call(designer, "download_asset", remainder).Get("data_base64").String())
	version["expected_version_uid"] = read["version_uid"]
	version["data_base64"], version["sha256"] = encode(logo), hash(logo)
	deny(designer, "create_asset_version", version)
	require.NoError(t, db.Model(&entity.Asset{}).Where("asset_uid = ?", uid).Update("expires_at", "2001-01-01").Error)
	deny(designer, status, read)
	deny(designer, "download_asset", read)
	var events []entity.AgentActivity
	require.NoError(t, db.Where("client_uid = ? AND asset_uid = ? AND outcome = ?", designer.id, uid, "allowed").Find(&events).Error)
	require.GreaterOrEqual(t, len(events), 4)
	var queries int64
	require.NoError(t, db.Model(&entity.AgentActivity{}).Where("client_uid = ? AND asset_uid = ? AND action = ? AND outcome = ?", designer.id, uid, status, "allowed").Count(&queries).Error)
	require.Greater(t, queries, int64(0))
	// Disconnect after opening Review. A stale checkbox cannot share with a
	// disconnected client, and reviewers can still make a private decision.
	orphan := call(peer, "upload_asset", map[string]any{"file_name": "additional.svg", "title": "New option", "sha256": hash(logo), "data_base64": encode(logo)})
	otherUID := orphan.Get("uid").String()
	t.Cleanup(func() {
		db.Unscoped().Where("asset_id = ?", otherUID).Delete(&entity.AssetVersion{})
		db.Where("asset_id = ?", otherUID).Delete(&entity.AssetEvent{})
		db.Unscoped().Where("asset_uid = ?", otherUID).Delete(&entity.Asset{})
	})
	otherPath := "assets/" + otherUID
	require.NotEmpty(t, owner("GET", otherPath, nil, 200).Get("ReviewAgent").String())
	require.Positive(t, entity.DeleteClientGrants(peer.id))
	require.False(t, owner("GET", otherPath, nil, 200).Get("ReviewAgent").Exists())
	disconnected := owner("GET", otherPath, nil, 200)
	require.Equal(t, "Creative review "+brand.BrandSlug, disconnected.Get("Submission.Agent").String())
	require.False(t, disconnected.Get("Submission.AIModel").Exists())
	owner("PUT", otherPath, map[string]any{"Version": 1, "ApprovalState": "rejected", "ShareWithAgent": true, "ReviewVersionUID": orphan.Get("version_uid").String(), "ChangeNote": "Sender left."}, 403)
	owner("PUT", otherPath, map[string]any{"Version": 1, "ApprovalState": "rejected", "ChangeNote": "Private."}, 200)
	require.NoError(t, db.Model(&entity.Asset{}).Where("asset_uid = ?", uid).Update("expires_at", "").Error)
	require.NoError(t, db.Model(&entity.AgentPolicy{}).Where("client_uid = ?", designer.id).Update("disabled", true).Error)
	require.Equal(t, "Creative review "+brand.BrandSlug, owner("GET", "assets/"+uid, nil, 200).Get("Submission.Agent").String())
	deny(designer, "get_brand_kit", kit)
	deny(designer, status, read)
}
