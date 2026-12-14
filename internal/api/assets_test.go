package api

import (
	"bytes"
	"context"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"hash/crc32"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"mime/multipart"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm/clause"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/rnd"
)

func TestManagedAssetThumbnailBounds(t *testing.T) {
	var buf bytes.Buffer
	require.NoError(t, png.Encode(&buf, image.NewNRGBA(image.Rect(0, 0, 8, 8))))
	data := buf.Bytes()
	hash := sha256.Sum256(data)
	v := entity.NewAssetVersion("thumbnail", 1)
	v.MimeType, v.FileSize, v.FileHash = "image/png", int64(len(data)), hex.EncodeToString(hash[:])

	t.Run("Canceled", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		src := bytes.NewReader(data)
		require.Empty(t, assetThumbnail(ctx, src, v))
		require.Equal(t, len(data), src.Len())
	})
	t.Run("SizeAndIntegrity", func(t *testing.T) {
		f := *v
		src := bytes.NewReader(data)
		f.FileSize = assetThumbnailMaxBytes + 1
		require.Empty(t, assetThumbnail(context.Background(), src, &f))
		require.Equal(t, len(data), src.Len())
		f.FileSize, f.FileHash = v.FileSize, strings.Repeat("0", 64)
		require.Empty(t, assetThumbnail(context.Background(), src, &f))
		require.Empty(t, assetThumbnail(context.Background(), bytes.NewReader(data[:len(data)-1]), v))
	})
	t.Run("OversizedGeometry", func(t *testing.T) {
		// Rewrite only the PNG header so the fixture never needs a large bitmap.
		header := bytes.Clone(data[:33])
		binary.BigEndian.PutUint32(header[16:20], 6000)
		binary.BigEndian.PutUint32(header[20:24], 4000)
		binary.BigEndian.PutUint32(header[29:33], crc32.ChecksumIEEE(header[12:29]))
		cfg, err := png.DecodeConfig(bytes.NewReader(header))
		require.NoError(t, err)
		require.Greater(t, cfg.Width*cfg.Height, assetThumbnailMaxPixels)
		hash := sha256.Sum256(header)
		f := *v
		f.FileSize, f.FileHash = int64(len(header)), hex.EncodeToString(hash[:])
		require.Empty(t, assetThumbnail(context.Background(), bytes.NewReader(header), &f))
	})
	t.Run("CacheKeysAndEviction", func(t *testing.T) {
		var cache assetThumbnailStore
		cache.remember(v, data)
		require.Equal(t, data, cache.lookup(v))
		f := *v
		f.FileHash = strings.Repeat("0", 64)
		require.Empty(t, cache.lookup(&f))
		f.FileHash = v.FileHash
		for range cache.items {
			f.VersionUID = rnd.GenerateUID(entity.AssetVersionUID)
			cache.remember(&f, data)
		}
		require.Empty(t, cache.lookup(v))
		require.Equal(t, data, cache.lookup(&f))
	})
}

func TestManagedAssetLifecycle(t *testing.T) {
	app, router, conf := NewApiTest()
	prepareConfigOptionsSuccessTest(t, conf)
	opts := conf.Options()
	opts.ReadOnly = false
	opts.UploadAllow = ""
	opts.UploadLimit = 1
	opts.StoragePath = t.TempDir()
	opts.OriginalsPath = t.TempDir()
	opts.ImportPath = t.TempDir()
	st := conf.Settings()
	features, download := st.Features, st.Download
	t.Cleanup(func() { st.Features, st.Download = features, download })
	st.Features.Edit = true
	st.Features.Archive = true
	st.Features.Upload = true
	st.Features.DisableAssetVersioning = false
	st.Features.Download = true
	st.Download.Disabled = false
	st.Download.Originals = true
	CreateAsset(router)
	GetAsset(router)
	SearchAssets(router)
	DownloadAsset(router)
	GetAssetThumbnail(router)
	UpdateAsset(router)
	DeleteAsset(router)
	GetPublicAsset(router)
	CreateAssetRendition(router)
	GetAssetRenditions(router)
	token := AuthenticateAdmin(app, router)
	require.NotEmpty(t, token)
	deleteSessionOnCleanup(t, token)
	const root = "/api/v1/assets"
	do := func(method, route, data, content string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, route, strings.NewReader(data))
		r.Header.Set("Content-Type", content)
		header.SetAuthorization(r, token)
		w := httptest.NewRecorder()
		app.ServeHTTP(w, r)
		return w
	}
	send := func(method, route, data string) *httptest.ResponseRecorder {
		return do(method, route, data, "application/json")
	}
	upload := func(route, name, content string, fields map[string]string) *httptest.ResponseRecorder {
		var body bytes.Buffer
		m := multipart.NewWriter(&body)
		part, err := m.CreateFormFile("file", name)
		require.NoError(t, err)
		_, err = part.Write([]byte(content))
		require.NoError(t, err)
		for k, v := range fields {
			require.NoError(t, m.WriteField(k, v))
		}
		require.NoError(t, m.Close())
		return do("POST", route, body.String(), m.FormDataContentType())
	}
	read := func(r *httptest.ResponseRecorder) assetResponse {
		t.Helper()
		require.Equal(t, 200, r.Code, r.Body.String())
		require.NotContains(t, r.Body.String(), "StoragePath")
		require.NotContains(t, r.Body.String(), "FilePath")
		var a assetResponse
		require.NoError(t, json.Unmarshal(r.Body.Bytes(), &a))
		return a
	}
	cleanup := func(uid string) {
		t.Cleanup(func() {
			db := entity.UnscopedDb()
			for _, model := range []any{&entity.AssetRendition{}, &entity.AssetVersion{}, &entity.AssetEvent{}} {
				db.Where("asset_id = ?", uid).Delete(model)
			}
			db.Where("asset_uid = ?", uid).Delete(&entity.Asset{})
		})
	}
	assert.Equal(t, 401, PerformRequest(app, "GET", root).Code)
	for _, payload := range []string{`{"FilePath":"../","FileName":"config"}`, `{"ApprovalState":"approved"}`, `{"PhotoUID":"../"}`} {
		assert.Equal(t, 400, send("POST", root, payload).Code)
	}
	assert.Equal(t, 400, upload(root, "bad.pdf", "x", map[string]string{"StoragePath": "../../config"}).Code)
	assert.Equal(t, 400, upload(root, "bad.pdf", "x", map[string]string{"ExpiresAt": "2026-02-30"}).Code)
	assert.Equal(t, 413, upload(root, "huge.mov", strings.Repeat("x", 1<<20+1), nil).Code)
	entries, err := os.ReadDir(filepath.Join(opts.StoragePath, "managed-assets"))
	require.NoError(t, err)
	assert.Empty(t, entries)
	a := read(upload(root, "Guide.pdf", "version-one", map[string]string{"BrandID": "Northwind", "CampaignID": "Spring", "Keywords": "launch brief"}))
	uid := a.AssetUID
	cleanup(uid)
	path := root + "/" + uid
	require.True(t, a.CanDownload)
	require.True(t, a.CanEdit)
	require.True(t, a.CanApprove)
	assert.Equal(t, entity.AssetTypeDocument, a.AssetType)
	assert.Equal(t, entity.ApprovalStateDraft, a.ApprovalState)
	require.Len(t, a.Versions, 1)
	require.Len(t, a.History, 1)
	assert.Equal(t, "uploaded", a.History[0].Action)
	assert.Equal(t, "Guide.pdf", a.AssetTitle)
	assert.Equal(t, 1, a.Version)
	first := a.VersionUID
	assert.Equal(t, 404, PerformRequest(app, "GET", "/api/v1/public/assets/"+uid).Code)
	r := send("GET", root+"?q=LAUNCH+guide&brand_id=Northwind&campaign_id=Spring", "")
	require.Equal(t, 200, r.Code, r.Body.String())
	assert.Contains(t, r.Body.String(), uid)
	assert.NotContains(t, send("GET", root+"?q=literal%25", "").Body.String(), uid)
	assert.Equal(t, 409, send("GET", path+"/download?approved=true", "").Code)
	assert.Equal(t, 409, send("PUT", path, `{"ApprovalState":"approved","Version":2}`).Code)
	assert.Equal(t, 400, send("PUT", path, `{"ApprovalState":"published"}`).Code)
	a = read(send("PUT", path, `{"ApprovalState":"in_review","License":"Web only","ChangeNote":"Review please","Version":1}`))
	assert.Equal(t, "Review please", a.History[0].Note)
	assert.Equal(t, "Web only", a.License)
	a = read(send("PUT", path, `{"ApprovalState":"approved","Version":1}`))
	assert.Equal(t, entity.ApprovalStateApproved, a.ApprovalState)
	r = send("GET", path+"/download?approved=true&version="+first, "")
	assert.Equal(t, "version-one", r.Body.String())
	setState := func(state entity.ApprovalState) {
		require.NoError(t, entity.Db().Model(&entity.Asset{}).Where("asset_uid = ?", a.AssetUID).Update("approval_state", state).Error)
	}
	setState(entity.ApprovalStatePublished)
	assert.Equal(t, 409, send("GET", path+"/download?approved=true&version="+first, "").Code)
	assert.Equal(t, "version-one", send("GET", path+"/download?approved=true&allow_published=true&version="+first, "").Body.String())
	assert.Equal(t, 409, send("GET", path+"/download?approved=true&allow_published=true&version=stale", "").Code)
	setState(entity.ApprovalStateApproved)
	assert.Equal(t, "application/octet-stream", r.Header().Get("Content-Type"))
	assert.Contains(t, r.Header().Get("Content-Disposition"), "attachment")
	st.Download.Originals = false
	assert.Equal(t, 403, send("GET", path+"/download", "").Code)
	st.Download.Originals = true
	a = read(upload(path+"/versions", "second.pdf", "version-two", map[string]string{"Version": "1", "ChangeNote": "Revise"}))
	require.Equal(t, 2, a.Version)
	assert.Equal(t, entity.ApprovalStateDraft, a.ApprovalState)
	assert.Equal(t, 409, upload(path+"/versions", "third.pdf", "third", map[string]string{"Version": "1"}).Code)
	assert.Equal(t, "version-two", send("GET", path+"/download", "").Body.String())
	assert.Equal(t, "version-one", send("GET", path+"/download?version="+first, "").Body.String())
	assert.Equal(t, 409, send("POST", path+"/versions/"+first+"/restore", `{"Version":1}`).Code)
	a = read(send("POST", path+"/versions/"+first+"/restore", `{"Version":2}`))
	assert.Equal(t, 3, a.Version)
	assert.Equal(t, first, a.Versions[0].SourceVersionID)
	assert.Equal(t, "version-one", send("GET", path+"/download", "").Body.String())
	a = read(send("PUT", path, `{"ExpiresAt":"2001-01-01"}`))
	assert.False(t, a.CanDownload)
	assert.Equal(t, 403, send("GET", path+"/download", "").Code)
	assert.Equal(t, 403, send("PUT", path, `{"ApprovalState":"approved","Version":3}`).Code)
	opts.ReadOnly = true
	assert.Equal(t, 403, send("DELETE", path, "").Code)
	opts.ReadOnly = false
	assert.Equal(t, 204, send("DELETE", path, "").Code)
	assert.Equal(t, 404, send("GET", path+"/download", "").Code)
	assert.Equal(t, 404, send("GET", path, "").Code)

	t.Run("UsageRights", func(t *testing.T) {
		file := read(upload(root, "rights.pdf", "proof", map[string]string{
			"RightsOwner": " Studio ", "CreditLine": "Photo by Studio", "Delivery": "team_only",
			"StartsAt": "2999-01-01", "ExpiresAt": "2999-01-31",
		}))
		cleanup(file.AssetUID)
		route := root + "/" + file.AssetUID
		assert.Equal(t, "Studio", file.RightsOwner)
		assert.Equal(t, "Photo by Studio", file.CreditLine)
		assert.Equal(t, "team_only", file.Delivery)
		assert.False(t, file.CanApprove || file.CanDownload || file.CanDownloadHistory || file.CanShare)
		assert.Equal(t, 403, send("GET", route+"/download", "").Code)
		const approve = `{"Version":1,"ApprovalState":"approved"}`
		assert.Equal(t, 403, send("PUT", route, approve).Code)
		for _, body := range []string{
			`{"Delivery":"custom"}`, `{"StartsAt":"2028-02-30"}`, `{"StartsAt":"2999-02-01"}`,
			`{"ExpiresAt":"2021-01-01"}`, `{"CreditLine":"\u0000"}`,
			`{"RightsOwner":"` + strings.Repeat("é", 128) + `"}`,
			`{"CreditLine":"` + strings.Repeat("A", 513) + `"}`,
		} {
			assert.Equal(t, 400, send("PUT", route, body).Code)
		}
		today := assetDate()
		current := read(send("PUT", route, `{"StartsAt":"`+today+`","ExpiresAt":"`+today+`"}`))
		require.True(t, current.CanApprove && current.CanDownload && current.CanDownloadHistory)
		current = read(send("PUT", route, approve))
		assert.False(t, current.CanShare)
		assert.Equal(t, "proof", send("GET", route+"/download?approved=true", "").Body.String())
		manager := entity.UserFixtures.Get("bob")
		manager.UserRole = acl.RoleAssetAdmin.String()
		application := entity.NewSession(3600, 0).SetUser(&manager).SetScope("assets")
		require.True(t, assetManager(application))
		require.False(t, assetTeamSession(application))
		require.False(t, assetTeamSession(entity.NewSession(3600, 0).SetUser(&manager).SetProvider(authn.ProviderApplication)))
		visible := func() int64 {
			var count int64
			require.NoError(t, visibleAssets(entity.Db(), application).Where("asset_uid = ?", file.AssetUID).Count(&count).Error)
			return count
		}
		require.Zero(t, visible())
		blank := ""
		assert.ErrorIs(t, (assetFields{Delivery: &blank}).applyFromSession(&current.Asset, application), errAssetDenied)
		current = read(send("PUT", route, `{"Delivery":"no_links","CreditLine":""}`))
		assert.Equal(t, entity.ApprovalStateDraft, current.ApprovalState)
		assert.Empty(t, current.CreditLine)
		assert.Equal(t, "Studio", current.RightsOwner)
		assert.False(t, read(send("PUT", route, approve)).CanShare)
		require.Zero(t, visible())
		read(send("PUT", route, `{"Delivery":""}`))
		read(send("PUT", route, approve))
		require.Equal(t, int64(1), visible())
		read(send("PUT", route, `{"StartsAt":"2999-01-01","ExpiresAt":""}`))
		require.Zero(t, visible())
	})

	t.Run("IsolatedUsers", func(t *testing.T) {
		admin := token
		defer func() { token = admin }()
		account := func(role acl.Role) string {
			t.Helper()
			u := entity.NewUser()
			u.UserName = rnd.GenerateUID(entity.UserUID)
			u.UserRole = role.String()
			u.CanLogin = true
			require.NoError(t, u.Create())
			t.Cleanup(func() {
				db := entity.UnscopedDb()
				db.Delete(&entity.UserDetails{}, "user_uid = ?", u.UserUID)
				db.Delete(&entity.UserSettings{}, "user_uid = ?", u.UserUID)
				db.Delete(u)
			})
			s := entity.NewSession(3600, 0).SetUser(u).SetGrantType(authn.GrantPassword)
			require.NoError(t, s.Create())
			t.Cleanup(func() { _ = s.Delete() })
			return s.AuthToken()
		}
		author := account(acl.RoleContributor)
		peer := account(acl.RoleContributor)
		reviewer := account(acl.RoleReviewer)
		token = author
		file := read(upload(root, "internal.key", "deck", nil))
		cleanup(file.AssetUID)
		route := root + "/" + file.AssetUID
		assert.False(t, file.CanApprove)
		assert.False(t, file.CanShare)
		assert.Equal(t, 403, upload(root, "terms.key", "draft", map[string]string{"License": "free"}).Code)
		for _, body := range []string{`{"Delivery":""}`, `{"RightsOwner":"Me"}`, `{"License":""}`, `{"StartsAt":""}`, `{"ExpiresAt":""}`, `{"CreditLine":""}`} {
			assert.Equal(t, 403, send("PUT", route, body).Code)
		}
		assert.Equal(t, 403, send("PUT", route, `{"ApprovalState":"approved","Version":1}`).Code)
		for _, token = range []string{peer, reviewer} {
			assert.Equal(t, 404, send("GET", route, "").Code)
			assert.Equal(t, 404, send("GET", route+"/download", "").Code)
			assert.NotContains(t, send("GET", root, "").Body.String(), file.AssetUID)
		}
		token = author
		read(send("PUT", route, `{"ApprovalState":"in_review","Version":1}`))
		token = reviewer
		view := read(send("GET", route, ""))
		assert.True(t, view.CanApprove)
		assert.Empty(t, view.History)
		assert.False(t, view.CanEdit)
		assert.Equal(t, 204, send("PUT", route, `{"ApprovalState":"rejected","ChangeNote":"Please revise","Version":1}`).Code)
		assert.Equal(t, 404, send("GET", route, "").Code)
		token = author
		assert.Equal(t, "Please revise", read(send("GET", route, "")).History[0].Note)
		video := read(upload(route+"/versions", "presentation.MP4", "revised", nil))
		assert.Equal(t, entity.AssetTypeVideo, video.AssetType)
		assert.Equal(t, "video/mp4", video.MimeType)
		read(send("PUT", route, `{"ApprovalState":"in_review","Version":2}`))
		token = reviewer
		read(send("PUT", route, `{"ApprovalState":"approved","Version":2}`))
		for _, token = range []string{peer, reviewer, author} {
			assert.Equal(t, "revised", send("GET", route+"/download?approved=true", "").Body.String())
			assert.Equal(t, 403, send("GET", route+"/download?version="+file.VersionUID, "").Code)
			assert.Equal(t, 403, send("PUT", route, `{"Title":"Modified"}`).Code)
			assert.Equal(t, 403, send("DELETE", route, "").Code)
		}
		token = admin
		assert.Equal(t, 409, send("GET", route+"/download?approved=true&version="+file.VersionUID, "").Code)
		assert.Equal(t, "deck", send("GET", route+"/download?version="+file.VersionUID, "").Body.String())
	})

	t.Run("ExplicitOverwrite", func(t *testing.T) {
		defer func() { st.Features.DisableAssetVersioning = false }()
		file := read(upload(root, "draft.pdf", "initial", nil))
		cleanup(file.AssetUID)
		route := root + "/" + file.AssetUID
		oldest := file.VersionUID
		replace := func(data string, fields map[string]string) *httptest.ResponseRecorder {
			return upload(route+"/versions", "draft.pdf", data, fields)
		}
		file = read(replace("revision 2", map[string]string{"Version": "1"}))
		second := file.VersionUID
		read(send("PUT", route, `{"Version":2,"ApprovalState":"approved"}`))
		st.Features.DisableAssetVersioning = true
		for _, fields := range []map[string]string{
			{"Version": "2"},
			{"ReplaceCurrent": "true"},
			{"Version": "1", "ReplaceCurrent": "true"},
		} {
			assert.Equal(t, 409, replace("skipped", fields).Code)
		}
		assert.Equal(t, 409, replace("revision 2", map[string]string{"Version": "2", "ReplaceCurrent": "true"}).Code)
		assert.Equal(t, "revision 2", send("GET", route+"/download?approved=true", "").Body.String())
		file = read(replace("revision 3", map[string]string{"Version": "2", "ReplaceCurrent": "true"}))
		assert.Equal(t, 3, file.Version)
		assert.NotEqual(t, second, file.VersionUID)
		assert.Equal(t, entity.ApprovalStateDraft, file.ApprovalState)
		require.Len(t, file.Versions, 2)
		assert.Equal(t, oldest, file.Versions[1].VersionUID)
		assert.Equal(t, 404, send("GET", route+"/download?version="+second, "").Code)
		assert.NoFileExists(t, filepath.Join(opts.StoragePath, "managed-assets", file.AssetUID, second))
		assert.Equal(t, "revision 3", send("GET", route+"/download", "").Body.String())
		restore := route + "/versions/" + oldest + "/restore"
		assert.Equal(t, 409, send("POST", restore, `{"Version":3}`).Code)
		file = read(send("POST", restore, `{"Version":3,"ReplaceCurrent":true}`))
		require.Len(t, file.Versions, 2)
		assert.Equal(t, 4, file.Version)
		assert.Equal(t, "initial", send("GET", route+"/download", "").Body.String())
		file = read(replace("revision 5", map[string]string{"Version": "4", "ReplaceCurrent": "true"}))
		assert.Equal(t, "initial", send("GET", route+"/download?version="+oldest, "").Body.String())
		assert.Equal(t, "replaced", file.History[0].Action)
		assert.GreaterOrEqual(t, len(file.History), 5)
		st.Features.DisableAssetVersioning = false
		assert.Equal(t, 409, replace("skipped", map[string]string{"Version": "5", "ReplaceCurrent": "true"}).Code)
		file = read(replace("revision 6", map[string]string{"Version": "5"}))
		require.Len(t, file.Versions, 3)
		assert.Equal(t, 6, file.Version)
		assert.Equal(t, 5, file.Versions[1].VersionNumber)
		assert.Equal(t, 1, file.Versions[2].VersionNumber)
	})

	t.Run("PrivateThumbnails", func(t *testing.T) {
		source := NewTestJpeg(t, 600, 400)
		file := read(upload(root, "review.jpg", string(source), nil))
		cleanup(file.AssetUID)
		path := root + "/" + file.AssetUID
		preview := path + "/thumbnail?version=" + file.VersionUID
		require.Equal(t, 401, PerformRequest(app, "GET", preview).Code)
		require.Equal(t, 400, send("GET", path+"/thumbnail", "").Code)
		response := send("GET", preview, "")
		require.Equal(t, 200, response.Code)
		assert.Equal(t, "image/png", response.Header().Get("Content-Type"))
		assert.Contains(t, response.Header().Get("Cache-Control"), "no-store")
		assert.Equal(t, "nosniff", response.Header().Get("X-Content-Type-Options"))
		assert.False(t, bytes.Equal(source, response.Body.Bytes()))
		info, e := png.DecodeConfig(bytes.NewReader(response.Body.Bytes()))
		require.NoError(t, e)
		require.Equal(t, 128, info.Width)
		require.Equal(t, 85, info.Height)
		assert.Equal(t, response.Body.Bytes(), send("GET", preview, "").Body.Bytes())
		require.Len(t, read(send("GET", path, "")).History, 1)
		st.Download.Originals = false
		assert.Equal(t, 403, send("GET", preview, "").Code)
		st.Download.Originals = true
		db := entity.Db().Model(&entity.Asset{}).Where("asset_uid = ?", file.AssetUID)
		require.NoError(t, db.Update("expires_at", "2001-01-01").Error)
		assert.Equal(t, 403, send("GET", preview, "").Code)
		require.NoError(t, db.Update("expires_at", "").Error)
		require.NoError(t, db.Update("starts_at", "2999-01-01").Error)
		assert.Equal(t, 403, send("GET", preview, "").Code)
		require.NoError(t, db.Update("starts_at", "").Error)
		im := image.NewNRGBA(image.Rect(0, 0, 24, 38))
		im.Set(5, 5, color.NRGBA{R: 101, G: 205, B: 213, A: 255})
		var data bytes.Buffer
		require.NoError(t, png.Encode(&data, im))
		revision := read(upload(path+"/versions", "transparent.png", data.String(), map[string]string{"Version": "1"}))
		assert.Equal(t, 204, send("GET", preview, "").Code)
		next := path + "/thumbnail?version=" + revision.VersionUID
		pic, e := png.Decode(send("GET", next, "").Body)
		require.NoError(t, e)
		require.Equal(t, im.Bounds(), pic.Bounds())
		_, _, _, alpha := pic.At(0, 0).RGBA()
		require.Zero(t, alpha)
		require.Equal(t, 204, send("DELETE", path, "").Code)
		require.Equal(t, 404, send("GET", next, "").Code)
		data.Reset()
		require.NoError(t, gif.Encode(&data, im, nil))
		animation := read(upload(root, "animated.gif", data.String(), nil))
		cleanup(animation.AssetUID)
		assert.Equal(t, 200, send("GET", root+"/"+animation.AssetUID+"/thumbnail?version="+animation.VersionUID, "").Code)
		for _, name := range []string{"script.png", "document.pdf", "vector.svg"} {
			unsupported := read(upload(root, name, "<svg/>", nil))
			cleanup(unsupported.AssetUID)
			r := send("GET", root+"/"+unsupported.AssetUID+"/thumbnail?version="+unsupported.VersionUID, "")
			require.Equal(t, 204, r.Code)
			require.Empty(t, r.Body.Bytes())
		}
	})

	t.Run("OriginalSnapshot", func(t *testing.T) {
		db := entity.Db()
		p := entity.NewPhoto(false)
		p.PhotoUID = rnd.GenerateUID(entity.PhotoUID)
		p.PhotoTitle = "Managed original"
		require.NoError(t, db.Omit(clause.Associations).Create(&p).Error)
		t.Cleanup(func() { entity.UnscopedDb().Delete(&p) })
		data := NewTestJpeg(t, 600, 400)
		hash := sha1.Sum(data) // Existing PhotoPrism index format.
		f := entity.File{PhotoUID: p.PhotoUID, PhotoID: p.ID, FileUID: rnd.GenerateUID(entity.FileUID), FileName: "test.jpg", FileRoot: "/", FilePrimary: true, FileType: "jpg", FileHash: hex.EncodeToString(hash[:])}
		require.NoError(t, db.Omit(clause.Associations).Create(&f).Error)
		t.Cleanup(func() { entity.UnscopedDb().Delete(&f) })
		filename := filepath.Join(opts.OriginalsPath, f.FileName)
		require.NoError(t, os.WriteFile(filename, data, 0600))
		body := `{"PhotoUID":"` + p.PhotoUID + `"}`
		linked := read(send("POST", root, body))
		cleanup(linked.AssetUID)
		assert.Equal(t, p.PhotoTitle, linked.AssetTitle)
		assert.Equal(t, 409, send("POST", root, body).Code)
		require.NoError(t, os.WriteFile(filename, []byte("changed"), 0600))
		route := root + "/" + linked.AssetUID
		assert.Equal(t, data, send("GET", route+"/download", "").Body.Bytes())
		r := send("GET", route+"/download?size=small", "")
		require.Equal(t, 200, r.Code)
		scaled, e := jpeg.DecodeConfig(r.Body)
		require.NoError(t, e)
		assert.Equal(t, 240, scaled.Width)
		assert.Equal(t, 160, scaled.Height)
		assert.Equal(t, 200, send("POST", route+"/renditions", `{"Preset":"small"}`).Code)
		assert.Contains(t, send("GET", route+"/renditions", "").Body.String(), linked.VersionUID)
		assert.Equal(t, 204, send("DELETE", route, "").Code)
		assert.Equal(t, 409, send("POST", root, body).Code)
		require.NoError(t, db.Model(&p).Update("photo_private", true).Error)
		assert.Equal(t, 403, send("POST", root, body).Code)
	})

	t.Run("ReviewOptions", func(t *testing.T) {
		db := entity.Db()
		brand := entity.NewBrand("Review studio", rnd.GenerateUID(entity.BrandUID))
		require.NoError(t, brand.Create())
		t.Cleanup(func() { db.Unscoped().Delete(brand) })
		key := strings.Repeat("b", 64)
		add := func(slot int) assetResponse {
			t.Helper()
			data := NewTestJpeg(t, 1080+slot, 700)
			file := read(upload(root, "option.jpg", string(data), map[string]string{"BrandID": brand.BrandUID}))
			cleanup(file.AssetUID)
			require.False(t, file.CanCompare)
			require.NoError(t, db.Model(&entity.AssetVersion{}).Where("version_uid = ?", file.VersionUID).Updates(entity.Values{
				"review_batch_key": key, "review_option": slot, "review_brand_id": brand.BrandUID, "review_campaign_id": "",
				"ai_generated": true, "ai_model": "Studio model", "AIPrompt": "private prompt",
			}).Error)
			require.NoError(t, db.Model(&entity.Asset{}).Where("asset_uid = ?", file.AssetUID).Update("approval_state", entity.ApprovalStateReview).Error)
			return file
		}
		b, a := add(2), add(1)
		route := root + "/" + a.AssetUID
		anchor := root + "?options_for=" + a.AssetUID
		path := anchor + "&options_version=" + a.VersionUID
		thumbnail := route + "/thumbnail?version=" + a.VersionUID
		compare := thumbnail + "&size=720"
		readOptions := func(url string) []assetResponse {
			t.Helper()
			r := send("GET", url, "")
			require.Equal(t, 200, r.Code, r.Body.String())
			for _, private := range []string{key, "ReviewOption", "ReviewBatch", "ReviewBrand", "ReviewCampaign", "private prompt", `"Versions":`, `"History":`} {
				require.NotContains(t, r.Body.String(), private)
			}
			var items []assetResponse
			require.NoError(t, json.Unmarshal(r.Body.Bytes(), &items))
			return items
		}
		require.Equal(t, 401, PerformRequest(app, "GET", path).Code)
		require.Equal(t, 401, PerformRequest(app, "GET", compare).Code)
		require.Equal(t, 400, send("GET", anchor, "").Code)
		require.Equal(t, 400, send("GET", path+"&brand_id="+brand.BrandUID, "").Code)
		require.Equal(t, 400, send("GET", path+"&options_for="+a.AssetUID, "").Code)
		require.Equal(t, 404, send("GET", anchor+"&options_version="+b.VersionUID, "").Code)
		detail := send("GET", route, "")
		require.NotContains(t, detail.Body.String(), key)
		require.NotContains(t, detail.Body.String(), "private prompt")
		require.True(t, read(detail).CanCompare)
		list := readOptions(root + "?brand_id=" + brand.BrandUID)
		require.Len(t, list, 2)
		require.True(t, list[0].CanCompare)
		rows := readOptions(path + "&count=4")
		require.Len(t, rows, 2)
		require.Equal(t, a.AssetUID, rows[0].AssetUID)
		require.Equal(t, b.AssetUID, rows[1].AssetUID)
		require.True(t, rows[0].CanCompare && rows[1].CanCompare)
		// A reviewer can compare the pending work, but cannot see a rejected
		// sibling or the submitting user's history. Contributors cannot
		// discover the relationship even for a file they can otherwise see.
		u := entity.UserFixtures.Get("bob")
		u.UserRole = acl.RoleReviewer.String()
		reviewer := entity.NewSession(3600, 0).SetUser(&u)
		visible, err := reviewOptions(db, reviewer, a.AssetUID, a.VersionUID)
		require.NoError(t, err)
		require.Len(t, visible, 2)
		require.Empty(t, visible[0].Versions)
		require.NoError(t, db.Model(&entity.Asset{}).Where("asset_uid = ?", b.AssetUID).Update("approval_state", entity.ApprovalStateRejected).Error)
		visible, err = reviewOptions(db, reviewer, a.AssetUID, a.VersionUID)
		require.NoError(t, err)
		require.Len(t, visible, 1)
		require.Equal(t, a.AssetUID, visible[0].AssetUID)
		_, err = reviewOptions(db, reviewer, b.AssetUID, b.VersionUID)
		require.Error(t, err)
		require.NoError(t, db.Model(&entity.Asset{}).Where("asset_uid = ?", b.AssetUID).Update("approval_state", entity.ApprovalStateApproved).Error)
		u.UserRole = acl.RoleContributor.String()
		contributor := entity.NewSession(3600, 0).SetUser(&u)
		_, err = reviewOptions(db, contributor, b.AssetUID, b.VersionUID)
		require.ErrorIs(t, err, errAssetDenied)
		require.Len(t, readOptions(path+"&count=1&offset=1"), 1)
		require.Empty(t, readOptions(path+"&offset=10"))
		require.Equal(t, 400, send("GET", thumbnail+"&size=20000", "").Code)
		for _, example := range []struct {
			url   string
			width int
		}{{thumbnail, 128}, {compare, 720}, {thumbnail, 128}} {
			r := send("GET", example.url, "")
			require.Equal(t, 200, r.Code)
			require.Contains(t, r.Header().Get("Cache-Control"), "no-store")
			cfg, err := png.DecodeConfig(r.Body)
			require.NoError(t, err)
			require.Equal(t, example.width, cfg.Width)
		}
		require.Len(t, read(send("GET", route, "")).History, 1)
		st.Download.Originals = false
		require.Equal(t, 404, send("GET", path, "").Code)
		require.Equal(t, 403, send("GET", compare, "").Code)
		require.False(t, read(send("GET", route, "")).CanCompare)
		st.Download.Originals = true

		// Even a manager must not compare a file that expired or was moved.
		set := func(id, column, value string) {
			t.Helper()
			require.NoError(t, db.Model(&entity.Asset{}).Where("asset_uid = ?", id).Update(column, value).Error)
		}
		set(b.AssetUID, "expires_at", "2001-01-01")
		require.Len(t, readOptions(path), 1)
		set(b.AssetUID, "expires_at", "")
		set(b.AssetUID, "campaign_id", rnd.GenerateUID(entity.CampaignUID))
		require.Len(t, readOptions(path), 1)
		set(b.AssetUID, "campaign_id", "")
		set(a.AssetUID, "brand_id", rnd.GenerateUID(entity.BrandUID))
		require.Equal(t, 404, send("GET", path, "").Code)
		require.Equal(t, 204, send("GET", compare, "").Code)
		set(a.AssetUID, "brand_id", brand.BrandUID)
		require.Len(t, readOptions(path), 2)
		other := root + "/" + b.AssetUID
		require.Equal(t, 204, send("DELETE", other, "").Code)
		require.Len(t, readOptions(path), 1)

		next := read(upload(route+"/versions", "new.jpg", string(NewTestJpeg(t, 300, 300)), map[string]string{"Version": "1"}))
		require.False(t, next.CanCompare)
		require.Equal(t, 404, send("GET", path, "").Code)
		require.Equal(t, 204, send("GET", compare, "").Code)
		restored := read(send("POST", route+"/versions/"+a.VersionUID+"/restore", `{"Version":2}`))
		require.False(t, restored.CanCompare)
		require.Equal(t, a.FileHash, restored.FileHash)
		var v entity.AssetVersion
		require.NoError(t, db.Where("version_uid = ?", restored.VersionUID).Take(&v).Error)
		require.True(t, v.AIGenerated)
		require.Equal(t, "Studio model", v.AIModel)
		require.Empty(t, v.AIPrompt)
		require.Nil(t, v.ReviewBatchKey)
		require.Empty(t, v.ReviewOption)
	})
}

func TestManagedAssetGrants(t *testing.T) {
	for _, entry := range []struct {
		role                           acl.Role
		manager, view, create, approve bool
	}{
		{acl.RoleAdmin, true, true, true, true},
		{acl.RoleAssetAdmin, true, true, true, true},
		{acl.RoleReviewer, false, true, false, true},
		{acl.RoleContributor, false, true, true, false},
		{acl.RoleBrandManager, false, false, false, false},
		{acl.RoleExternalVendor, false, false, false, false},
		{acl.RoleGuest, false, false, false, false},
	} {
		t.Run(entry.role.String(), func(t *testing.T) {
			u := entity.UserFixtures.Get("bob")
			u.UserRole = entry.role.String()
			sess := entity.NewSession(3600, 0).SetUser(&u)
			assert.Equal(t, entry.manager, assetManager(sess))
			assert.Equal(t, entry.view, assetGrant(sess, acl.ActionView))
			assert.Equal(t, entry.create, assetGrant(sess, acl.ActionCreate))
			assert.Equal(t, entry.approve, assetGrant(sess, acl.ActionApprove))
		})
	}
}
