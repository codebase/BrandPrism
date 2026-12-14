package api

import (
	"encoding/json"
	"net/http"
	"path"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/entity"
)

func TestManagedAssetLinks(t *testing.T) {
	app, router, conf := NewApiTest()
	prepareConfigOptionsSuccessTest(t, conf)
	setDownloadSettings(t, true, false, false)
	setSharing(t, true)
	originals := conf.Settings().Download.Originals
	edit := conf.Settings().Features.Edit
	t.Cleanup(func() { conf.Settings().Features.Edit = edit })
	conf.Settings().Features.Edit = true
	conf.Options().ReadOnly = false
	conf.Options().UploadAllow = ""
	t.Cleanup(func() { conf.Settings().Download.Originals = originals })
	conf.Settings().Download.Originals = true
	conf.Options().StoragePath = t.TempDir()
	conf.Options().OriginalsPath = t.TempDir()
	conf.Options().ImportPath = t.TempDir()
	AssetLinks(router)
	UpdateAsset(router)
	admin := AuthenticateAdmin(app, router)
	require.NotEmpty(t, admin)
	deleteSessionOnCleanup(t, admin)

	const payload = "approved document"
	a := entity.NewAsset(entity.AssetTypeDocument)
	v := entity.NewAssetVersion(a.AssetUID, 1)
	v.FileName = "brand.pdf"
	cleanup, err := saveAssetBlob(v, strings.NewReader(payload), "")
	require.NoError(t, err)
	t.Cleanup(cleanup)
	currentAssetVersion(a, v)
	a.ExpiresAt = time.Now().UTC().AddDate(0, 0, 1).Format(time.DateOnly)
	db := entity.Db()
	require.NoError(t, db.Create(a).Error)
	t.Cleanup(func() {
		_ = revokeAssetLinks(db, a.AssetUID)
		db.Where("asset_id = ?", a.AssetUID).Delete(&entity.AssetEvent{})
		db.Where("asset_id = ?", a.AssetUID).Delete(&entity.AssetVersion{})
		db.Unscoped().Delete(a)
	})
	require.NoError(t, db.Create(v).Error)
	uri := "/api/v1/assets/" + a.AssetUID + "/links"
	const request = `{"Version":1,"Days":7}`
	require.GreaterOrEqual(t, PerformRequestWithBody(app, "POST", uri, request).Code, 400)
	require.Equal(t, http.StatusForbidden, AuthenticatedRequestWithBody(app, "POST", uri, request, admin).Code)
	require.NoError(t, db.Model(a).Update("approval_state", entity.ApprovalStateApproved).Error)
	require.Equal(t, http.StatusBadRequest, AuthenticatedRequestWithBody(app, "POST", uri, `{"Version":1,"Days":31}`, admin).Code)
	require.Equal(t, http.StatusConflict, AuthenticatedRequestWithBody(app, "POST", uri, `{"Version":2,"Days":7}`, admin).Code)
	create := func() assetLinkResult {
		t.Helper()
		w := AuthenticatedRequestWithBody(app, "POST", uri, request, admin)
		require.Equal(t, http.StatusCreated, w.Code)
		require.Contains(t, w.Header().Get("Cache-Control"), "no-store")
		var result assetLinkResult
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &result))
		require.True(t, strings.HasPrefix(result.Path, "/api/v1/public/asset-links/"))
		require.NotEmpty(t, result.LinkUID)
		require.Equal(t, 1, result.Version)
		end, _ := time.Parse(time.DateOnly, a.ExpiresAt)
		require.True(t, result.ExpiresAt.Equal(end.AddDate(0, 0, 1)))
		return result
	}
	link := create()
	other := create()
	require.False(t, link.Path == other.Path)
	secret := path.Base(link.Path)
	var stored entity.AssetLink
	require.NoError(t, db.Where("link_uid = ?", link.LinkUID).First(&stored).Error)
	require.True(t, assetLinkHash(secret) == stored.TokenHash)
	list := AuthenticatedRequest(app, "GET", uri, admin)
	require.Equal(t, http.StatusOK, list.Code)
	require.Contains(t, list.Body.String(), link.LinkUID)
	require.False(t, strings.Contains(list.Body.String(), secret) || strings.Contains(list.Body.String(), stored.TokenHash))
	w := PerformRequest(app, "GET", link.Path)
	require.Equal(t, http.StatusOK, w.Code)
	require.Equal(t, payload, w.Body.String())
	require.Contains(t, w.Header().Get("Content-Disposition"), "attachment")
	require.Contains(t, w.Header().Get("Cache-Control"), "no-store")
	require.Equal(t, "no-referrer", w.Header().Get("Referrer-Policy"))
	require.Equal(t, "nosniff", w.Header().Get("X-Content-Type-Options"))

	denied := func(url string) {
		t.Helper()
		res := PerformRequest(app, "GET", url)
		require.Equal(t, http.StatusNotFound, res.Code)
		require.Empty(t, res.Body.String())
	}
	denied(path.Dir(link.Path) + "/" + strings.Repeat("x", 43))
	conf.Options().Public = true
	denied(link.Path)
	conf.Options().Public = false
	conf.Settings().Download.Originals = false
	denied(link.Path)
	conf.Settings().Download.Originals = true
	for _, change := range []struct {
		field     string
		bad, good any
	}{
		{"version", 2, 1},
		{"version_uid", "unrelated", v.VersionUID},
		{"approval_state", "draft", entity.ApprovalStateApproved},
		{"expires_at", "2000-01-01", a.ExpiresAt},
		{"starts_at", "2999-01-01", ""},
		{"delivery", "team_only", ""},
		{"delivery", "no_links", ""},
		{"deleted_at", time.Now().UTC(), nil},
	} {
		update := func(value any) error {
			return db.Unscoped().Model(&entity.Asset{}).Where("asset_uid = ?", a.AssetUID).UpdateColumn(change.field, value).Error
		}
		require.NoError(t, update(change.bad))
		denied(link.Path)
		if change.field == "delivery" || change.field == "starts_at" {
			require.Equal(t, http.StatusForbidden, AuthenticatedRequestWithBody(app, "POST", uri, request, admin).Code)
		}
		require.NoError(t, update(change.good))
		require.Equal(t, http.StatusOK, PerformRequest(app, "GET", link.Path).Code)
	}
	require.Equal(t, http.StatusNoContent, AuthenticatedRequest(app, "DELETE", uri+"/"+link.LinkUID, admin).Code)
	denied(link.Path)
	require.Equal(t, http.StatusOK, PerformRequest(app, "GET", other.Path).Code)
	require.NoError(t, db.Model(&entity.AssetLink{}).Where("link_uid = ?", other.LinkUID).Update("expires_at", time.Now().UTC().Add(-time.Minute)).Error)
	denied(other.Path)
	link = create()
	// Reapproving the same revision must never reactivate a withdrawn URL.
	for _, body := range []string{`{"Version":1,"Delivery":"team_only"}`, `{"Version":1,"Delivery":""}`, `{"Version":1,"ApprovalState":"approved"}`} {
		res := AuthenticatedRequestWithBody(app, "PUT", path.Dir(uri), body, admin)
		require.Equal(t, http.StatusOK, res.Code)
	}
	denied(link.Path)
}
