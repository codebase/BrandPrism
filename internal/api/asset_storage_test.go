package api

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/authn"
)

func TestManagedAssetStorage(t *testing.T) {
	t.Setenv("BRANDPRISM_ASSET_STORAGE", "local")
	app, router, conf := NewApiTest()
	prepareConfigOptionsSuccessTest(t, conf)
	conf.Options().StoragePath = t.TempDir()
	conf.Options().ImportPath = t.TempDir()
	conf.Options().OriginalsPath = t.TempDir()
	CreateAsset(router)
	GetAsset(router)
	const endpoint = "/api/v1/assets/storage"
	admin := AuthenticateAdmin(app, router)
	require.NotEmpty(t, admin)
	deleteSessionOnCleanup(t, admin)
	require.Equal(t, http.StatusUnauthorized, PerformRequest(app, "GET", endpoint).Code)
	for _, s := range []*entity.Session{
		entity.NewSession(3600, 0).SetUser(entity.UserFixtures.Pointer("guest")).SetGrantType(authn.GrantPassword),
		entity.NewSession(3600, 0).SetUser(entity.UserFixtures.Pointer("alice")).SetGrantType(authn.GrantPassword).SetScope("config assets"),
		entity.NewClientSession("usage-test", 3600, "*", authn.GrantPassword, entity.UserFixtures.Pointer("alice")),
	} {
		require.NoError(t, s.Create())
		t.Cleanup(func() { _ = s.Delete() })
		require.Equal(t, http.StatusForbidden, AuthenticatedRequest(app, "GET", endpoint, s.AuthToken()).Code)
	}
	conf.Options().Public = true
	require.Equal(t, http.StatusForbidden, AuthenticatedRequest(app, "GET", endpoint, admin).Code)
	conf.Options().Public = false
	conf.Options().DisableSettings = true
	require.Equal(t, http.StatusForbidden, AuthenticatedRequest(app, "GET", endpoint, admin).Code)
	conf.Options().DisableSettings = false
	check := func(expected string) {
		t.Helper()
		w := AuthenticatedRequest(app, "GET", endpoint, admin)
		require.Equal(t, http.StatusOK, w.Code)
		require.Contains(t, w.Header().Get("Cache-Control"), "no-store")
		// Exact keys ensure the API returns aggregates only.
		require.JSONEq(t, expected, w.Body.String())
	}
	check(`{"Versions":0,"Bytes":0,"CurrentBytes":0,"RetainedBytes":0,"S3Bytes":0,"LocalBytes":0,"Backend":"local"}`)
	base := filepath.Join(conf.StoragePath(), "managed-assets")
	require.NoDirExists(t, base)

	db := entity.Db()
	a := entity.NewAsset(entity.AssetTypeDocument)
	dir := filepath.Join(base, a.AssetUID)
	require.NoError(t, os.MkdirAll(dir, 0700))
	add := func(n int, payload string) *entity.AssetVersion {
		t.Helper()
		v := entity.NewAssetVersion(a.AssetUID, n)
		v.StoragePath = v.VersionUID
		v.FileName = "private-document.pdf"
		v.FileSize = int64(len(payload))
		if payload != "" {
			require.NoError(t, os.WriteFile(filepath.Join(dir, v.StoragePath), []byte(payload), 0600))
		}
		return v
	}
	first := add(1, "first")
	second := add(2, "v2")
	missing := add(3, "")
	missing.FileSize = 4000
	invalid := add(4, "")
	invalid.StoragePath = "../untrusted"
	restored := add(5, "")
	restored.StoragePath, restored.FileSize = first.StoragePath, first.FileSize
	restored.SourceVersionID = first.VersionUID
	currentAssetVersion(a, restored)
	_ = add(6, "unreferenced")
	require.NoError(t, db.Create(a).Error)
	t.Cleanup(func() {
		db.Where("asset_id = ?", a.AssetUID).Delete(&entity.AssetVersion{})
		db.Unscoped().Delete(a)
	})
	for _, v := range []*entity.AssetVersion{first, second, missing, invalid, restored} {
		require.NoError(t, db.Create(v).Error)
	}
	check(`{"Versions":2,"Bytes":7,"CurrentBytes":5,"RetainedBytes":2,"S3Bytes":0,"LocalBytes":7,"Backend":"local"}`)
	require.NoError(t, db.Delete(a).Error)
	check(`{"Versions":2,"Bytes":7,"CurrentBytes":0,"RetainedBytes":7,"S3Bytes":0,"LocalBytes":7,"Backend":"local"}`)
	require.NoError(t, os.Remove(filepath.Join(dir, first.StoragePath)))
	check(`{"Versions":1,"Bytes":2,"CurrentBytes":0,"RetainedBytes":2,"S3Bytes":0,"LocalBytes":2,"Backend":"local"}`)

	// Old S3 references remain billable after switching the write backend.
	// Multiple revisions still share one immutable object.
	b := entity.NewAsset(entity.AssetTypeDocument)
	remote := entity.NewAssetVersion(b.AssetUID, 1)
	remote.StoragePath = "s3-" + strings.Repeat("a", 32) + "-" + remote.VersionUID
	remote.FileName, remote.FileSize = "press.pdf", 11
	copyVersion := entity.NewAssetVersion(b.AssetUID, 2)
	copyVersion.StoragePath, copyVersion.FileSize = remote.StoragePath, remote.FileSize
	copyVersion.SourceVersionID = remote.VersionUID
	currentAssetVersion(b, copyVersion)
	require.NoError(t, db.Create(b).Error)
	t.Cleanup(func() {
		db.Where("asset_id = ?", b.AssetUID).Delete(&entity.AssetVersion{})
		db.Unscoped().Delete(b)
	})
	require.NoError(t, db.Create(remote).Error)
	require.NoError(t, db.Create(copyVersion).Error)
	check(`{"Versions":2,"Bytes":13,"CurrentBytes":11,"RetainedBytes":2,"S3Bytes":11,"LocalBytes":2,"Backend":"local"}`)
	conf.Options().StoragePath = t.TempDir()
	check(`{"Versions":1,"Bytes":11,"CurrentBytes":11,"RetainedBytes":0,"S3Bytes":11,"LocalBytes":0,"Backend":"local"}`)
	require.NoDirExists(t, filepath.Join(conf.StoragePath(), "managed-assets"))
	require.NoError(t, db.Delete(b).Error)
	check(`{"Versions":1,"Bytes":11,"CurrentBytes":0,"RetainedBytes":11,"S3Bytes":11,"LocalBytes":0,"Backend":"local"}`)
	require.NoError(t, db.Model(copyVersion).Update("file_size", 12).Error)
	_, err := measureAssetStorage(t.Context())
	require.ErrorContains(t, err, "invalid managed S3 object size")
}
