package api

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"mime/multipart"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/rnd"
)

func TestValidAssetFolder(t *testing.T) {
	for _, folder := range []string{"", "Launch/Print", "Été 2026/ロゴ", strings.Repeat("a/", 31) + "a", strings.Repeat("a", 255)} {
		assert.True(t, validAssetFolder(folder), "%q", folder)
	}
	for _, folder := range []string{
		"/", "/tmp", "../secret", "a/./b", "a/../b", "a//b", "a/", "C:/etc", "a\\b",
		".git", "a/.env", "__MACOSX", "x/Nul.pdf", "com1", "AUX", "a/b.", " x", "a /b",
		"a\x00b", "a\nb", "a\u202eb", "a\xffb", "a?b", "a<b", "a:b",
		strings.Repeat("a/", 32) + "b", strings.Repeat("é", 128), strings.Repeat(strings.Repeat("a", 255)+"/", 4) + "b",
	} {
		assert.False(t, validAssetFolder(folder), "%q", folder)
	}
}

func TestAssetImports(t *testing.T) {
	app, router, conf := NewApiTest()
	prepareConfigOptionsSuccessTest(t, conf)
	opts := conf.Options()
	opts.ReadOnly = false
	opts.UploadAllow = ""
	opts.StoragePath = t.TempDir()
	opts.OriginalsPath = t.TempDir()
	opts.ImportPath = t.TempDir()
	st := conf.Settings()
	features := st.Features
	t.Cleanup(func() { st.Features = features })
	st.Features.Upload = true
	st.Features.Edit = true
	CreateAsset(router)
	SearchAssets(router)
	admin := AuthenticateAdmin(app, router)
	require.NotEmpty(t, admin)
	deleteSessionOnCleanup(t, admin)

	const root = "/api/v1/assets"
	const folders = root + "/import/folders"
	const check = root + "/import/check"
	const folder = "Launch/Print"
	brand, campaign := "Studio-"+rnd.Base36(8), "Print-"+rnd.Base36(8)
	assignment := "brand_id=" + brand + "&campaign_id=" + campaign
	data := []byte("proof-" + rnd.Base36(16))
	digest := sha256.Sum256(data)
	hash := hex.EncodeToString(digest[:])
	upload := func(token, dest, campaignID, declared string, extra ...map[string]string) *httptest.ResponseRecorder {
		t.Helper()
		var body bytes.Buffer
		form := multipart.NewWriter(&body)
		part, err := form.CreateFormFile("file", "proof.pdf")
		require.NoError(t, err)
		_, err = part.Write(data)
		require.NoError(t, err)
		fields := map[string]string{"BrandID": brand, "CampaignID": campaignID, "Folder": dest}
		if declared != "" {
			fields["ImportSHA256"] = declared
		}
		for _, overrides := range extra {
			for k, v := range overrides {
				fields[k] = v
			}
		}
		for key, value := range fields {
			require.NoError(t, form.WriteField(key, value))
		}
		require.NoError(t, form.Close())
		r := httptest.NewRequest("POST", root, &body)
		r.Header.Set("Content-Type", form.FormDataContentType())
		header.SetAuthorization(r, token)
		w := httptest.NewRecorder()
		app.ServeHTTP(w, r)
		return w
	}
	read := func(w *httptest.ResponseRecorder) assetResponse {
		t.Helper()
		require.Equal(t, 200, w.Code, w.Body.String())
		var a assetResponse
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &a))
		require.NotEmpty(t, a.AssetUID)
		if w.Header().Get("X-Import-Duplicate") == "" {
			t.Cleanup(func() {
				db := entity.UnscopedDb()
				db.Where("asset_id = ?", a.ID).Delete(&entity.AssetCollection{})
				db.Where("asset_id = ?", a.AssetUID).Delete(&entity.AssetVersion{})
				db.Where("asset_id = ?", a.AssetUID).Delete(&entity.AssetEvent{})
				db.Where("asset_uid = ?", a.AssetUID).Delete(&entity.Asset{})
			})
		}
		return a
	}
	values := func(w *httptest.ResponseRecorder) []string {
		t.Helper()
		require.Equal(t, 200, w.Code, w.Body.String())
		var result []string
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &result))
		require.NotNil(t, result)
		return result
	}
	probe := func(token, brandID, campaignID string, hashes ...string) *httptest.ResponseRecorder {
		t.Helper()
		body, err := json.Marshal(assetImportCheck{BrandID: brandID, CampaignID: campaignID, Hashes: hashes})
		require.NoError(t, err)
		return AuthenticatedRequestWithBody(app, "POST", check, string(body), token)
	}

	assert.Equal(t, 401, PerformRequest(app, "GET", folders).Code)
	assert.Equal(t, 401, PerformRequest(app, "POST", check).Code)
	assert.Equal(t, 400, upload(admin, "../etc", campaign, hash).Code)
	assert.Equal(t, 400, upload(admin, folder, campaign, strings.Repeat("0", 64)).Code)
	assert.Equal(t, 400, probe(admin, brand, campaign, strings.Repeat("F", 64)).Code)
	assert.Equal(t, 400, probe(admin, brand, campaign, "bad").Code)
	assert.Equal(t, 400, probe(admin, brand, campaign).Code)
	many := make([]string, 251)
	for i := range many {
		many[i] = hash
	}
	assert.Equal(t, 400, probe(admin, brand, campaign, many...).Code)
	assert.Equal(t, 400, AuthenticatedRequestWithBody(app, "POST", check, `{"Hashes":["`+hash+`"],"Token":"x"}`, admin).Code)
	require.Empty(t, values(probe(admin, brand, campaign, hash)))

	initial := upload(admin, folder, campaign, hash)
	require.Empty(t, initial.Header().Get("X-Import-Duplicate"))
	a := read(initial)
	require.Equal(t, folder, a.AssetFolder)
	require.Equal(t, hash, a.FileHash)
	assert.Equal(t, []string{hash}, values(probe(admin, brand, campaign, many[:250]...)))
	assert.Empty(t, values(probe(admin, brand, "", hash)))
	assert.Empty(t, values(probe(admin, "", campaign, hash)))
	assert.Empty(t, values(probe(admin, "", "", hash)))

	again := upload(admin, folder, campaign, hash)
	require.Equal(t, a.AssetUID, read(again).AssetUID)
	require.Equal(t, "true", again.Header().Get("X-Import-Duplicate"))
	other := read(upload(admin, "", "", hash))
	require.NotEqual(t, a.AssetUID, other.AssetUID)
	require.Empty(t, other.AssetFolder)
	assert.Equal(t, []string{hash}, values(probe(admin, brand, "", hash)))

	get := func(route string) *httptest.ResponseRecorder { return AuthenticatedRequest(app, "GET", route, admin) }
	assert.Equal(t, []string{folder}, values(get(folders+"?"+assignment)))
	assert.Equal(t, []string{folder}, values(get(folders+"?brand_id="+brand)))
	assert.Equal(t, []string{folder}, values(get(folders+"?campaign_id="+campaign)))
	assert.Contains(t, values(get(folders)), folder)
	assert.Empty(t, values(get(folders+"?brand_id="+brand+"&campaign_id=")))
	assert.Empty(t, values(get(folders+"?brand_id=&campaign_id="+campaign)))
	assert.Equal(t, 400, get(folders+"?brand_id=&brand_id="+brand).Code)
	result := get(root + "?folder=Launch&brand_id=" + brand)
	require.Equal(t, 200, result.Code, result.Body.String())
	assert.Contains(t, result.Body.String(), a.AssetUID)
	assert.NotContains(t, result.Body.String(), other.AssetUID)
	assert.NotContains(t, get(root+"?folder=Laun&brand_id="+brand).Body.String(), a.AssetUID)
	assert.Equal(t, 400, get(root+"?folder=../bad").Code)

	// Another contributor must not learn the folder or digest of a private draft.
	u := newAccessTestUser(t, acl.RoleContributor.String())
	status, peer := accessTestLogin(app, u)
	require.Equal(t, 200, status)
	require.NotEmpty(t, peer)
	assert.Empty(t, values(AuthenticatedRequest(app, "GET", folders+"?"+assignment, peer)))
	assert.Empty(t, values(probe(peer, brand, campaign, hash)))
	own := read(upload(peer, folder, campaign, hash))
	require.NotEqual(t, a.AssetUID, own.AssetUID)
	assert.Equal(t, own.AssetUID, read(upload(peer, folder, campaign, hash)).AssetUID)
	assert.Equal(t, []string{hash}, values(probe(peer, brand, campaign, hash)))

	client, err := entity.AddClientSession("Import test", 3600, "*", authn.GrantCLI, u)
	require.NoError(t, err)
	assert.Equal(t, 403, AuthenticatedRequest(app, "GET", folders, client.AuthToken()).Code)
	assert.Equal(t, 403, probe(client.AuthToken(), brand, campaign, hash).Code)
	t.Run("ManagedCollections", func(t *testing.T) {
		const endpoint = root + "/import/collections"
		const headerName = "X-Import-Collection"
		db := entity.Db()
		require.True(t, db.Migrator().HasTable("asset_collections"))
		name := "Launch – Été " + rnd.Base36(10)
		t.Cleanup(func() {
			entity.UnscopedDb().Where("collection_name IN ?", []string{name, name + " extra"}).Delete(&entity.Collection{})
		})
		newCollection := map[string]string{"NewCollection": name}
		var count int64
		expectCount := func(n int64) {
			t.Helper()
			require.NoError(t, db.Model(&entity.Collection{}).Where("collection_name IN ?", []string{name, name + " extra"}).Count(&count).Error)
			require.Equal(t, n, count)
		}
		require.Equal(t, 401, PerformRequest(app, "GET", endpoint).Code)
		require.Equal(t, 403, AuthenticatedRequest(app, "GET", endpoint, client.AuthToken()).Code)
		for _, query := range []string{"?count=1001", "?offset=-1", "?brand_id=x&brand_id=y", "?brand_id=" + strings.Repeat("a", 43)} {
			assert.Equal(t, 400, get(endpoint+query).Code)
		}
		for _, bad := range []string{"", ".", "..", " hi", "hi ", "a/b", "a\\b", "x\x00y", "a\u202eb", strings.Repeat("é", 65)} {
			assert.False(t, validImportCollectionName(bad))
		}
		assert.True(t, validImportCollectionName(strings.Repeat("é", 64)))
		assert.Equal(t, 400, upload(admin, folder, "new", "", newCollection).Code)
		assert.Equal(t, 400, upload(admin, folder, "new", hash, map[string]string{"NewCollection": " "}).Code)
		assert.Equal(t, 400, upload(admin, folder, "new", hash, map[string]string{"CollectionID": "invalid"}).Code)
		assert.Equal(t, 400, upload(admin, folder, "new", hash, newCollection, map[string]string{"CollectionID": rnd.GenerateUID(entity.CollectionUID)}).Code)
		dup := upload(admin, folder, campaign, hash, newCollection)
		require.Equal(t, a.AssetUID, read(dup).AssetUID)
		require.Empty(t, dup.Header().Get(headerName))
		expectCount(0)
		create := upload(admin, folder, "new", hash, newCollection)
		one := read(create)
		uid := create.Header().Get(headerName)
		require.True(t, rnd.IsUID(uid, entity.CollectionUID))
		existing := map[string]string{"CollectionID": uid}
		add := upload(admin, folder, "another", hash, existing)
		two := read(add)
		require.Equal(t, uid, add.Header().Get(headerName))
		reuse := upload(admin, folder, "third", hash, newCollection)
		three := read(reuse)
		require.Equal(t, uid, reuse.Header().Get(headerName))
		expectCount(1)
		var collection entity.Collection
		require.NoError(t, db.Preload("Assets").Where("collection_uid = ?", uid).First(&collection).Error)
		assert.Len(t, collection.Assets, 3)
		assert.Equal(t, 3, collection.AssetCount)
		assert.Equal(t, one.CreatedBy, collection.CreatedBy)
		assert.Equal(t, brand, collection.BrandID)
		route := endpoint + "?brand_id=" + brand
		list := get(route)
		require.Equal(t, 200, list.Code, list.Body.String())
		expected, _ := json.Marshal([]assetImportCollection{{UID: uid, Name: name, BrandID: brand}})
		assert.JSONEq(t, string(expected), list.Body.String())
		assert.Contains(t, get(endpoint).Body.String(), uid)
		assert.NotContains(t, get(endpoint+"?brand_id=").Body.String(), uid)
		assert.JSONEq(t, "[]", get(route+"&offset=1").Body.String())
		assert.Equal(t, 400, get(root+"?collection_id=bad").Code)
		filtered := root + "?collection_id=" + uid
		members := get(filtered)
		require.Equal(t, 200, members.Code, members.Body.String())
		for _, result := range []assetResponse{one, two, three} {
			assert.Contains(t, members.Body.String(), result.AssetUID)
		}
		assert.NotContains(t, members.Body.String(), a.AssetUID)
		assert.JSONEq(t, "[]", AuthenticatedRequest(app, "GET", route, peer).Body.String())
		assert.JSONEq(t, "[]", AuthenticatedRequest(app, "GET", filtered, peer).Body.String())
		assert.Equal(t, 403, AuthenticatedRequest(app, "GET", filtered, client.AuthToken()).Code)
		assert.Equal(t, 404, upload(peer, folder, "private", hash, existing).Code)
		assert.Equal(t, 404, upload(admin, folder, "private", hash, existing, map[string]string{"BrandID": ""}).Code)
		assert.NotContains(t, get(root+"?campaign_id=private").Body.String(), hash)
		unassigned := upload(admin, folder, "", hash, newCollection, map[string]string{"BrandID": ""})
		read(unassigned)
		require.NotEqual(t, uid, unassigned.Header().Get(headerName))
		assert.Contains(t, get(endpoint+"?brand_id=").Body.String(), unassigned.Header().Get(headerName))
		expectCount(2)
		require.NoError(t, collection.Delete())
		assert.JSONEq(t, "[]", get(filtered).Body.String())
		assert.JSONEq(t, "[]", get(route).Body.String())
		assert.Equal(t, 404, upload(admin, folder, "after-delete", hash, existing).Code)
		recreated := upload(admin, folder, "after-delete", hash, newCollection)
		read(recreated)
		assert.NotEqual(t, uid, recreated.Header().Get(headerName))
		expectCount(2)
	})
	opts.ReadOnly = true
	assert.Equal(t, 403, get(folders).Code)
	assert.Equal(t, 403, probe(admin, brand, campaign, hash).Code)
}
