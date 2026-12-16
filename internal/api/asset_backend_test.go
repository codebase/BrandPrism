package api

import (
	"archive/zip"
	"bytes"
	"context"
	"io"
	iofs "io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/entity"
)

// saveAssetBlob is the synchronous entry point used by fixture builders.
func saveAssetBlob(v *entity.AssetVersion, src io.Reader, sourceHash string) (func(), error) {
	return saveAssetBlobContext(context.Background(), v, src, sourceHash)
}

// configureAssetTestBucket exercises the SDK against an isolated conditional store.
func configureAssetTestBucket(t *testing.T) {
	t.Helper()
	type blob struct {
		data   []byte
		digest string
	}
	var mu sync.Mutex
	objects := make(map[string]blob)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		key := r.URL.Path
		if !strings.HasPrefix(key, "/test-assets/team/library/") || r.Header.Get("Authorization") == "" {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		item, exists := objects[key]
		switch r.Method {
		case http.MethodPut:
			if exists || r.Header.Get("If-None-Match") != "*" {
				w.WriteHeader(http.StatusPreconditionFailed)
				return
			}
			b, err := io.ReadAll(r.Body)
			if err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			objects[key] = blob{b, r.Header.Get("X-Amz-Meta-Sha256")}
			w.Header().Set("ETag", `"revision"`)
		case http.MethodGet, http.MethodHead:
			if !exists {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			w.Header().Set("X-Amz-Meta-Sha256", item.digest)
			w.Header().Set("ETag", `"revision"`)
			w.Header().Set("Content-Type", "application/octet-stream")
			http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(item.data))
		case http.MethodDelete:
			delete(objects, key)
			w.WriteHeader(http.StatusNoContent)
		default:
			w.WriteHeader(http.StatusMethodNotAllowed)
		}
	}))
	t.Cleanup(srv.Close)
	t.Setenv("BRANDPRISM_PLAN", "")
	t.Setenv("BRANDPRISM_ASSET_STORAGE", "s3")
	t.Setenv("BRANDPRISM_S3_ENDPOINT", srv.URL)
	t.Setenv("BRANDPRISM_S3_REGION", "us-east-1")
	t.Setenv("BRANDPRISM_S3_BUCKET", "test-assets")
	t.Setenv("BRANDPRISM_S3_PREFIX", "team/library")
	t.Setenv("BRANDPRISM_S3_PATH_STYLE", "true")
	dir := t.TempDir()
	for _, field := range []string{"ACCESS_KEY_ID", "SECRET_ACCESS_KEY"} {
		name := filepath.Join(dir, field)
		require.NoError(t, os.WriteFile(name, []byte("test-only-"+field), 0600))
		t.Setenv("BRANDPRISM_S3_"+field+"_FILE", name)
	}
}

// TestS3ManagedAssetLifecycle applies the same access and version rules as local storage.
func TestS3ManagedAssetLifecycle(t *testing.T) {
	configureAssetTestBucket(t)
	t.Run("Lifecycle", TestManagedAssetLifecycle)
}

// TestS3MixedManagedLibrary proves a backend switch is non-destructive in both directions.
func TestS3MixedManagedLibrary(t *testing.T) {
	_, _, c := NewApiTest()
	prepareConfigOptionsSuccessTest(t, c)
	opts := c.Options()
	opts.StoragePath, opts.OriginalsPath, opts.SidecarPath, opts.ImportPath = t.TempDir(), t.TempDir(), t.TempDir(), t.TempDir()
	opts.UploadAllow = ""
	a := entity.NewAsset(entity.AssetTypeDocument)
	save := func(n int, body string) (*entity.AssetVersion, func()) {
		t.Helper()
		v := entity.NewAssetVersion(a.AssetUID, n)
		v.FileName = "brand.pdf"
		discard, err := saveAssetBlobContext(t.Context(), v, strings.NewReader(body), "")
		require.NoError(t, err)
		return v, discard
	}
	require.Equal(t, "local", assetBackend())
	first, _ := save(1, "local original")
	require.Equal(t, first.VersionUID, first.StoragePath)
	configureAssetTestBucket(t)
	require.Equal(t, "s3", assetBackend())
	remote, _ := save(2, "remote revision")
	require.True(t, isS3Asset(remote))
	base := filepath.Join(opts.StoragePath, "managed-assets", a.AssetUID)
	require.NoFileExists(t, filepath.Join(base, remote.VersionUID))
	require.NoFileExists(t, filepath.Join(base, remote.StoragePath))
	require.FileExists(t, filepath.Join(base, first.VersionUID))

	// A rejected transaction must discard just its own object.
	uncommitted, discard := save(3, "uncommitted")
	discard()
	discard()
	_, err := assetBlobContext(t.Context(), uncommitted)
	require.ErrorIs(t, err, errAssetBackend)
	t.Setenv("BRANDPRISM_ASSET_STORAGE", "local")
	last, _ := save(3, "local again")
	require.False(t, isS3Asset(last))
	src, err := assetBlobContext(t.Context(), remote)
	require.NoError(t, err)
	part := make([]byte, 8)
	_, err = src.ReadAt(part, 7)
	require.NoError(t, err)
	require.Equal(t, "revision", string(part))
	require.NoError(t, src.Close())

	db := entity.Db()
	currentAssetVersion(a, last)
	require.NoError(t, db.Create(a).Error)
	t.Cleanup(func() {
		db.Where("asset_id = ?", a.AssetUID).Delete(&entity.AssetVersion{})
		db.Unscoped().Delete(a)
	})
	for _, v := range []*entity.AssetVersion{first, remote, last} {
		require.NoError(t, db.Create(v).Error)
	}
	var buf bytes.Buffer
	require.NoError(t, writeLibraryBackup(t.Context(), c, &buf, false))
	z, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	require.NoError(t, err)
	for i, body := range []string{"local original", "remote revision", "local again"} {
		payload, e := iofs.ReadFile(z, managedEntry(i+1))
		require.NoError(t, e)
		require.Equal(t, body, string(payload))
	}
	manifest, err := iofs.ReadFile(z, "managed/manifest.jsonl")
	require.NoError(t, err)
	require.NotContains(t, string(manifest), remote.StoragePath)
	require.NotContains(t, string(manifest), "test-assets")

	t.Setenv("BRANDPRISM_S3_PREFIX", "wrong")
	_, err = assetBlobContext(t.Context(), remote)
	require.ErrorIs(t, err, errAssetBackend)
	require.ErrorIs(t, removeAssetBlob(remote), errAssetBackend)
	require.Error(t, writeLibraryBackup(t.Context(), c, io.Discard, false))
	t.Setenv("BRANDPRISM_ASSET_STORAGE", "s3")
	bad := entity.NewAssetVersion(a.AssetUID, 4)
	bad.FileName = "rejected.pdf"
	_, err = saveAssetBlobContext(t.Context(), bad, strings.NewReader("refused"), "")
	require.ErrorIs(t, err, errAssetBackend)
	require.NoFileExists(t, filepath.Join(base, bad.VersionUID))
	t.Setenv("BRANDPRISM_S3_PREFIX", "team/library")
	require.NoError(t, removeAssetBlob(remote))
	require.Error(t, writeLibraryBackup(t.Context(), c, io.Discard, false))
	require.FileExists(t, filepath.Join(base, first.VersionUID))
}
