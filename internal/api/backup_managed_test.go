package api

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	iofs "io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/rnd"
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
	first.AIGenerated, first.AIModel = true, "Studio model"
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
	brand := entity.NewBrand("Private workshop", rnd.GenerateUID(entity.BrandUID))
	brand.Typography, brand.Guidelines, brand.PublicKit = "Studio Sans", "Keep clear space.", true
	brand.Palette = []entity.BrandColor{{Name: "Coral", Hex: "#F15564"}}
	brand.LogoAssetID = a.AssetUID
	brand.LogoVariants = []entity.BrandLogo{{Name: "Retired", AssetID: archived.AssetUID}}
	brand.CreatedBy = "private-actor"
	require.NoError(t, brand.Create())
	t.Cleanup(func() {
		db.Unscoped().Where("brand_id = ?", brand.BrandUID).Delete(&entity.Campaign{})
		db.Unscoped().Delete(brand)
	})
	campaigns := make([]entity.Campaign, 101)
	for i := range campaigns {
		campaigns[i] = entity.Campaign{BrandID: brand.BrandUID, CampaignName: fmt.Sprintf("Brief %d", i), Slug: fmt.Sprintf("brief-%d", i)}
	}
	last := &campaigns[100]
	last.Brief, last.ShareBrief, last.DueDate = "Private copy\nfor review", true, "2031-03-02"
	require.NoError(t, db.CreateInBatches(&campaigns, 25).Error)
	require.NoError(t, db.Delete(&campaigns[0]).Error)
	require.NoError(t, db.Unscoped().Model(&entity.Asset{}).Where("asset_uid IN ?", []string{a.AssetUID, archived.AssetUID}).
		Updates(map[string]any{"brand_id": brand.BrandUID, "campaign_id": last.CampaignUID, "license": "Private license", "expires_at": "2031-02-28", "keywords": "Print"}).Error)
	// Keep the archived asset's new fields empty to exercise legacy records.
	rights := entity.Values{
		"rights_owner": "Studio Limited", "credit_line": "© Studio 2031",
		"starts_at": "2031-02-01", "delivery": "team_only",
	}
	require.NoError(t, db.Model(a).Updates(rights).Error)
	_ = upload(a, 5, "Orphan.pdf", "uncommitted")
	var buf bytes.Buffer
	require.NoError(t, writeLibraryBackup(t.Context(), c, &buf, false))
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
	require.Nil(t, m.BrandRecords)
	for _, file := range []string{"brands", "campaigns", "assets"} {
		_, e := z.Open("managed/" + file + ".jsonl")
		require.ErrorIs(t, e, iofs.ErrNotExist)
	}
	require.Contains(t, m.Restore, "managed/manifest.jsonl")
	data := read("managed/manifest.jsonl")
	for _, s := range []string{"private-", "signature=", "/private/", "storage_path", "managed-assets", "Orphan.pdf", "Private license", "Private copy", "Studio model", "ai_generated"} {
		require.NotContains(t, string(data), s)
	}
	for field, value := range rights {
		require.NotContains(t, string(data), field)
		require.NotContains(t, string(data), value)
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

	t.Run("PrivateReferenceRecords", func(t *testing.T) {
		var archive bytes.Buffer
		require.NoError(t, writeLibraryBackup(t.Context(), c, &archive, true))
		zr, e := zip.NewReader(bytes.NewReader(archive.Bytes()), int64(archive.Len()))
		require.NoError(t, e)
		var summary libraryManifest
		raw, e := iofs.ReadFile(zr, "manifest.json")
		require.NoError(t, e)
		require.NoError(t, json.Unmarshal(raw, &summary))
		require.NotNil(t, summary.BrandRecords)
		require.Equal(t, 1, summary.BrandRecords.Schema)
		require.Equal(t, 2, summary.BrandRecords.Assets)
		require.GreaterOrEqual(t, summary.BrandRecords.Campaigns, 101)
		rows := func(name string, count int) []byte {
			t.Helper()
			data, e := iofs.ReadFile(zr, "managed/"+name+".jsonl")
			require.NoError(t, e)
			require.Equal(t, count, bytes.Count(data, []byte("\n")))
			for _, denied := range []string{"private-", "signature=", "/private/", "storage_path", "share_brief", "public_kit", "created_by", "ai_prompt", "change_note"} {
				require.NotContains(t, string(data), denied)
			}
			return data
		}
		kits := string(rows("brands", summary.BrandRecords.Brands))
		for _, value := range []string{"Private workshop", "Studio Sans", "Coral", "#F15564", "Keep clear space.", a.AssetUID, archived.AssetUID} {
			require.Contains(t, kits, value)
		}
		briefs := string(rows("campaigns", summary.BrandRecords.Campaigns))
		for _, value := range []string{campaigns[0].CampaignUID, `"archived":true`, last.CampaignUID, `Private copy\nfor review`, last.DueDate} {
			require.Contains(t, briefs, value)
		}
		assets := bytes.Split(bytes.TrimSpace(rows("assets", summary.BrandRecords.Assets)), []byte("\n"))
		for i, current := range []*entity.AssetVersion{restored, old} {
			var r backupAsset
			require.NoError(t, json.Unmarshal(assets[i], &r))
			require.Equal(t, current.AssetID, r.UID)
			require.Equal(t, current.VersionUID, r.VersionUID)
			require.Equal(t, brand.BrandUID, r.BrandUID)
			require.Equal(t, last.CampaignUID, r.CampaignUID)
			require.Equal(t, "Private license", r.License)
			require.Equal(t, "2031-02-28", r.ExpiresAt)
			require.Equal(t, "Print", r.Keywords)
			var fields map[string]any
			require.NoError(t, json.Unmarshal(assets[i], &fields))
			for key, value := range rights {
				if current == restored {
					require.Equal(t, value, fields[key])
				} else {
					require.NotContains(t, fields, key)
				}
			}
		}
		revisions := string(rows("manifest", summary.ManagedVersions))
		for field, value := range rights {
			require.NotContains(t, revisions, field)
			require.NotContains(t, revisions, value)
		}
		require.Equal(t, 1, strings.Count(revisions, `"ai_generated":true`))
		require.Equal(t, 1, strings.Count(revisions, `"ai_model":"Studio model"`))
	})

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

func TestBackupManagedReviewSets(t *testing.T) {
	NewApiTest()
	db := entity.Db()
	brand, campaign := rnd.GenerateUID(entity.BrandUID), rnd.GenerateUID(entity.CampaignUID)
	first, second, stale := strings.Repeat("a", 64), strings.Repeat("b", 64), strings.Repeat("c", 64)
	add := func(batch *string, option uint, assignedBrand, assignedCampaign string, replaced bool) {
		t.Helper()
		a := entity.NewAsset(entity.AssetTypeImage)
		a.BrandID, a.CampaignID, a.CreatedBy = assignedBrand, assignedCampaign, "private-actor"
		v := entity.NewAssetVersion(a.AssetUID, 1)
		v.StoragePath, v.FileName, v.MimeType, v.AssetType = v.VersionUID, "Concept.png", "image/png", a.AssetType
		v.FileSize, v.FileHash, v.CreatedBy = 10, strings.Repeat("d", 64), a.CreatedBy
		v.AIGenerated, v.AIModel = true, "Studio model"
		if batch != nil {
			v.ReviewBatchKey, v.ReviewOption = batch, option
			v.ReviewBrandID, v.ReviewCampaignID = brand, campaign
		}
		current := v
		if replaced {
			current = entity.NewAssetVersion(a.AssetUID, 2)
			current.StoragePath, current.FileName, current.MimeType, current.AssetType = current.VersionUID, v.FileName, v.MimeType, a.AssetType
			current.FileSize, current.FileHash, current.CreatedBy = v.FileSize, v.FileHash, a.CreatedBy
		}
		currentAssetVersion(a, current)
		require.NoError(t, db.Create(a).Error)
		t.Cleanup(func() {
			db.Where("asset_id = ?", a.AssetUID).Delete(&entity.AssetVersion{})
			db.Unscoped().Delete(a)
		})
		require.NoError(t, db.Create(v).Error)
		if replaced {
			require.NoError(t, db.Create(current).Error)
		}
	}
	add(&stale, 1, brand, campaign, true)
	add(&stale, 2, rnd.GenerateUID(entity.BrandUID), campaign, false)
	add(&stale, 3, brand, "", false)
	add(nil, 0, brand, campaign, false)
	add(&first, 4, brand, campaign, false)
	add(&second, 2, brand, campaign, false)
	add(&first, 1, brand, campaign, false)

	for _, private := range []bool{false, true} {
		var m libraryManifest
		if private {
			m.BrandRecords = &brandRecordCounts{Schema: 1}
		}
		var buf bytes.Buffer
		z := zip.NewWriter(&buf)
		_, err := backupManagedInventory(t.Context(), z, db, &m)
		require.NoError(t, err)
		require.NoError(t, z.Close())
		zr, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
		require.NoError(t, err)
		data, err := iofs.ReadFile(zr, "managed/manifest.jsonl")
		require.NoError(t, err)
		for _, denied := range []string{brand, campaign, first, second, stale, "private-actor", "review_batch", "review_brand", "review_campaign"} {
			require.NotContains(t, string(data), denied)
		}
		lines := bytes.Split(bytes.TrimSpace(data), []byte("\n"))
		require.Len(t, lines, 8)
		for i, line := range lines {
			if !private || i < 5 {
				require.NotContains(t, string(line), "review_")
				continue
			}
			var r managedRevision
			require.NoError(t, json.Unmarshal(line, &r))
			require.Equal(t, []int{1, 2, 1}[i-5], r.ReviewSet)
			require.Equal(t, []uint{4, 2, 1}[i-5], r.ReviewOption)
		}
	}
}

// TestBackupManagedMissingIndex prevents a silent partial export during a database outage.
func TestBackupManagedMissingIndex(t *testing.T) {
	c := config.NewMinimalTestConfig(t.TempDir())
	c.Options().OriginalsPath = t.TempDir()
	c.Options().SidecarPath = t.TempDir()
	c.Options().StoragePath = t.TempDir()
	require.NoError(t, os.Mkdir(filepath.Join(c.StoragePath(), "managed-assets"), 0700))
	require.ErrorContains(t, writeLibraryBackup(t.Context(), c, io.Discard, false), "managed file index unavailable")
	require.ErrorContains(t, writeLibraryBackup(t.Context(), c, io.Discard, true), "brand records unavailable")
}

// TestBackupManagedStream checks the streamed object before the archive is accepted.
func TestBackupManagedStream(t *testing.T) {
	payload := strings.Repeat("sample", 64)
	v := &entity.AssetVersion{FileSize: int64(len(payload)), FileHash: fmt.Sprintf("%x", sha256.Sum256([]byte(payload)))}
	write := func(ctx context.Context, body string) (*bytes.Buffer, error) {
		out := new(bytes.Buffer)
		z := zip.NewWriter(out)
		err := backupManagedStream(ctx, z, managedEntry(1), strings.NewReader(body), v, make([]byte, 19))
		require.NoError(t, z.Close())
		return out, err
	}
	data, err := write(t.Context(), payload)
	require.NoError(t, err)
	z, err := zip.NewReader(bytes.NewReader(data.Bytes()), int64(data.Len()))
	require.NoError(t, err)
	require.Len(t, z.File, 1)
	require.EqualValues(t, zip.Store, z.File[0].Method)
	raw, err := iofs.ReadFile(z, managedEntry(1))
	require.NoError(t, err)
	require.Equal(t, payload, string(raw))
	for _, bad := range []string{payload[:3], payload + "!", strings.Repeat("!", len(payload))} {
		_, err = write(t.Context(), bad)
		require.Error(t, err)
	}
	canceled, cancel := context.WithCancel(t.Context())
	cancel()
	_, err = write(canceled, payload)
	require.ErrorIs(t, err, context.Canceled)
}

// TestBackupManagedRemoteUnavailable verifies that removing S3 access prevents
// a partial backup, even when a same-named local file exists.
func TestBackupManagedRemoteUnavailable(t *testing.T) {
	_, _, c := NewApiTest()
	prepareConfigOptionsSuccessTest(t, c)
	c.Options().StoragePath = t.TempDir()
	c.Options().ImportPath = t.TempDir()
	c.Options().OriginalsPath = t.TempDir()
	t.Setenv("BRANDPRISM_ASSET_STORAGE", "local")
	t.Setenv("BRANDPRISM_S3_BUCKET", "")
	db := entity.Db()
	a := entity.NewAsset(entity.AssetTypeDocument)
	v := entity.NewAssetVersion(a.AssetUID, 1)
	v.StoragePath = "s3-" + strings.Repeat("b", 32) + "-" + v.VersionUID
	v.FileName, v.MimeType, v.AssetType = "catalog.pdf", "application/pdf", a.AssetType
	v.FileSize, v.FileHash = 5, fmt.Sprintf("%x", sha256.Sum256([]byte("bytes")))
	currentAssetVersion(a, v)
	require.NoError(t, db.Create(a).Error)
	t.Cleanup(func() {
		db.Where("asset_id = ?", a.AssetUID).Delete(&entity.AssetVersion{})
		db.Unscoped().Delete(a)
	})
	require.NoError(t, db.Create(v).Error)
	test := func() {
		t.Helper()
		z := zip.NewWriter(io.Discard)
		defer z.Close()
		m := &libraryManifest{}
		require.EqualError(t, backupManaged(t.Context(), z, c, db, m), "managed S3 object unavailable")
		require.Zero(t, m.ManagedFiles)
	}
	test()
	base := filepath.Join(c.StoragePath(), "managed-assets", a.AssetUID)
	require.NoDirExists(t, base)
	require.NoError(t, os.MkdirAll(base, 0700))
	require.NoError(t, os.WriteFile(filepath.Join(base, v.StoragePath), []byte("bytes"), 0600))
	test()
}
