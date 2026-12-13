package api

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	iofs "io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/internal/entity"
)

// TestBackupManaged exercises the real upload and archive code against temporary storage.
func TestBackupManaged(t *testing.T) {
	_, _, c := NewApiTest()
	prepareConfigOptionsSuccessTest(t, c)
	c.Options().StoragePath = t.TempDir()
	c.Options().OriginalsPath = t.TempDir()
	c.Options().SidecarPath = t.TempDir()
	c.Options().ImportPath = t.TempDir()
	c.Options().UploadAllow = ""
	db := entity.Db()
	base := filepath.Join(c.StoragePath(), "managed-assets")
	upload := func(a *entity.Asset, n int, name, payload string) *entity.AssetVersion {
		t.Helper()
		v := entity.NewAssetVersion(a.AssetUID, n)
		v.FileName = name
		v.AIPrompt = "private-prompt"
		v.ChangeNote = "https://private.invalid/?signature=secret"
		v.CreatedBy = "private-actor"
		_, err := saveAssetBlob(v, strings.NewReader(payload), "")
		require.NoError(t, err)
		return v
	}
	store := func(a *entity.Asset, versions ...*entity.AssetVersion) {
		t.Helper()
		currentAssetVersion(a, versions[len(versions)-1])
		a.FilePath = "/private/internal/path"
		require.NoError(t, db.Create(a).Error)
		t.Cleanup(func() {
			db.Where("asset_id = ?", a.AssetUID).Delete(&entity.AssetVersion{})
			db.Unscoped().Delete(a)
		})
		for _, v := range versions {
			require.NoError(t, db.Create(v).Error)
		}
	}
	a := entity.NewAsset(entity.AssetTypeDocument)
	first := upload(a, 1, "Print résumé.pdf", "first")
	// Overwriting can leave a gap in version numbers.
	second := upload(a, 3, "Updated.pdf", "third")
	restored := entity.NewAssetVersion(a.AssetUID, 4)
	restored.SourceVersionID = first.VersionUID
	restored.StoragePath, restored.FileName, restored.FileSize = first.StoragePath, first.FileName, first.FileSize
	restored.FileHash, restored.AssetType, restored.MimeType = first.FileHash, first.AssetType, first.MimeType
	store(a, first, second, restored)
	archived := entity.NewAsset(entity.AssetTypeDocument)
	old := upload(archived, 1, first.FileName, "archived")
	store(archived, old)
	require.NoError(t, db.Delete(archived).Error)
	_ = upload(a, 5, "Orphan.pdf", "uncommitted")
	var buf bytes.Buffer
	require.NoError(t, writeLibraryBackup(t.Context(), c, &buf))
	z, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	require.NoError(t, err)
	read := func(name string) []byte {
		t.Helper()
		data, e := iofs.ReadFile(z, name)
		require.NoError(t, e)
		return data
	}
	var m libraryManifest
	require.NoError(t, json.Unmarshal(read("manifest.json"), &m))
	require.Equal(t, 2, m.ManagedAssets)
	require.Equal(t, 4, m.ManagedVersions)
	require.Equal(t, 3, m.ManagedFiles)
	require.Contains(t, m.Restore, "managed/manifest.jsonl")
	data := read("managed/manifest.jsonl")
	for _, s := range []string{"private-", "signature=", "/private/", "storage_path", "managed-assets", "Orphan.pdf"} {
		require.NotContains(t, string(data), s)
	}
	lines := bytes.Split(bytes.TrimSpace(data), []byte("\n"))
	require.Len(t, lines, 4)
	for i, v := range []*entity.AssetVersion{first, second, restored, old} {
		var r managedRevision
		require.NoError(t, json.Unmarshal(lines[i], &r))
		require.Equal(t, v.AssetID, r.AssetUID)
		require.Equal(t, v.VersionUID, r.VersionUID)
		require.Equal(t, v.VersionNumber, r.VersionNumber)
		require.Equal(t, v.SourceVersionID, r.SourceVersionUID)
		require.Equal(t, v.FileName, r.OriginalName)
		require.Equal(t, v.FileSize, r.SizeBytes)
		require.Equal(t, v.FileHash, r.SHA256)
		require.Equal(t, i >= 2, r.Current)
		require.Equal(t, i == 3, r.Archived)
		require.Equal(t, managedEntry([]int{1, 2, 1, 3}[i]), r.Entry)
		require.Equal(t, []string{"first", "third", "first", "archived"}[i], string(read(r.Entry)))
	}
	for _, item := range z.File {
		require.NotContains(t, item.Name, a.AssetUID)
		require.NotContains(t, item.Name, first.FileName)
		require.NotContains(t, item.Name, "managed/files/00000004")
	}

	backup := func() error {
		t.Helper()
		z := zip.NewWriter(io.Discard)
		defer z.Close()
		return backupManaged(t.Context(), z, c, db, &libraryManifest{})
	}
	require.NoError(t, db.Model(a).Update("version_uid", first.VersionUID).Error)
	require.ErrorContains(t, backup(), "missing current managed revision")
	require.NoError(t, db.Model(a).Update("version_uid", restored.VersionUID).Error)
	require.NoError(t, db.Model(second).Update("storage_path", "../private").Error)
	require.ErrorContains(t, backup(), "invalid managed revision")
	require.NoError(t, db.Model(second).Update("storage_path", second.VersionUID).Error)
	require.NoError(t, db.Model(second).Update("file_name", "../private.pdf").Error)
	require.ErrorContains(t, backup(), "invalid managed revision")
	require.NoError(t, db.Model(second).Update("file_name", "Updated.pdf").Error)
	path := filepath.Join(base, archived.AssetUID, old.StoragePath)
	require.NoError(t, os.WriteFile(path, []byte("tampered"), 0600))
	require.ErrorContains(t, backup(), "checksum mismatch")
	require.NoError(t, os.Remove(path))
	require.ErrorContains(t, backup(), "managed file unavailable")
	target := filepath.Join(base, "other")
	require.NoError(t, os.WriteFile(target, []byte("archived"), 0600))
	require.NoError(t, os.Symlink(target, path))
	require.ErrorContains(t, backup(), "managed file unavailable")
}

// TestBackupManagedMissingIndex prevents a silent partial export during a database outage.
func TestBackupManagedMissingIndex(t *testing.T) {
	c := config.NewMinimalTestConfig(t.TempDir())
	c.Options().OriginalsPath = t.TempDir()
	c.Options().SidecarPath = t.TempDir()
	c.Options().StoragePath = t.TempDir()
	require.NoError(t, os.Mkdir(filepath.Join(c.StoragePath(), "managed-assets"), 0700))
	require.ErrorContains(t, writeLibraryBackup(t.Context(), c, io.Discard), "managed file index unavailable")
}
