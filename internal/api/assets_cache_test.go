package api

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/fs"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// TestAssetCacheSlots verifies mode, size, collision and corruption boundaries without using the global cache.
func TestAssetCacheSlots(t *testing.T) {
	dir := t.TempDir()
	v := entity.NewAssetVersion(rnd.GenerateUID(entity.AssetUID), 1)
	v.FileHash = "a"
	var data bytes.Buffer
	require.NoError(t, png.Encode(&data, image.NewRGBA(image.Rect(0, 0, 2, 2))))
	slot := newAssetCacheEntry(dir, v, "list", time.Time{}, true)
	require.Empty(t, slot.load())
	blocked := slot
	blocked.writable = false
	blocked.store(data.Bytes())
	require.Empty(t, slot.load())
	slot.store(data.Bytes())
	require.Equal(t, data.Bytes(), blocked.load())
	file := filepath.Join(slot.dir, slot.slot)
	info, err := os.Stat(file)
	require.NoError(t, err)
	require.Zero(t, info.Mode().Perm()&0077)
	other := newAssetCacheEntry(dir, v, "compare", time.Time{}, true)
	other.slot = slot.slot
	require.Empty(t, other.load())
	other.store(data.Bytes())
	require.Empty(t, slot.load())
	require.Equal(t, data.Bytes(), other.load())
	raw, err := os.ReadFile(file)
	require.NoError(t, err)
	raw[len(raw)-1] ^= 1
	require.NoError(t, os.WriteFile(file, raw, fs.ModeSecretFile))
	require.Empty(t, other.load())
	require.NoError(t, os.Remove(file))
	require.NoError(t, os.Symlink(filepath.Join(dir, "missing"), file))
	require.Empty(t, other.load())
	slot.store([]byte("raw original"))
	require.Empty(t, slot.load())
}

// TestAssetCacheColdProcess checks a warm disk read without reading the original a second time.
func TestAssetCacheColdProcess(t *testing.T) {
	_, _, conf := NewApiTest()
	prepareConfigOptionsSuccessTest(t, conf)
	dir := t.TempDir()
	conf.Options().StoragePath = dir
	original := conf.Options().CachePath
	conf.Options().CachePath = filepath.Join(dir, "cache")
	t.Cleanup(func() { conf.Options().CachePath = original })
	conf.Options().ReadOnly = false
	f, err := os.CreateTemp(dir, "example-*.png")
	require.NoError(t, err)
	defer f.Close()
	var buf bytes.Buffer
	require.NoError(t, png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 8, 6))))
	digest := sha256.Sum256(buf.Bytes())
	v := entity.NewAssetVersion(rnd.GenerateUID(entity.AssetUID), 1)
	v.MimeType, v.FileHash, v.FileSize, v.FileName = "image/png", hex.EncodeToString(digest[:]), int64(buf.Len()), "image.png"
	_, err = f.Write(buf.Bytes())
	require.NoError(t, err)
	ctx := context.Background()
	for _, compare := range []bool{true, false} {
		_, err = f.Seek(0, io.SeekStart)
		require.NoError(t, err)
		first := assetPreview(ctx, f, v, compare)
		require.NotEmpty(t, first)
		assetThumbnails.mu.Lock()
		clear(assetThumbnails.items[:])
		assetThumbnails.mu.Unlock()
		require.Equal(t, first, assetPreview(ctx, f, v, compare))
	}
	_, err = f.Seek(0, io.SeekStart)
	require.NoError(t, err)
	r, jpegData, err := renderAsset(ctx, f, v, entity.RenditionSmall)
	require.NoError(t, err)
	require.NotEmpty(t, jpegData)
	_, err = f.Seek(0, io.SeekEnd)
	require.NoError(t, err)
	again, same, err := renderAsset(ctx, f, v, entity.RenditionSmall)
	require.NoError(t, err)
	require.Equal(t, r.FileHash, again.FileHash)
	require.Equal(t, jpegData, same)
	require.ErrorIs(t, verifiedAssetSource(ctx, bytes.NewReader([]byte("wrong")), v), errAssetInput)
	canceled, cancel := context.WithCancel(ctx)
	cancel()
	_, err = acquireAssetDecode(canceled)
	require.ErrorIs(t, err, context.Canceled)
}

// BenchmarkAssetPreview compares verified raster decoding with an on-disk hit.
// Both cases bypass the process thumbnail cache, as after a restart.
func BenchmarkAssetPreview(b *testing.B) {
	_, _, conf := NewApiTest()
	cache, readOnly := conf.Options().CachePath, conf.Options().ReadOnly
	b.Cleanup(func() { conf.Options().CachePath, conf.Options().ReadOnly = cache, readOnly })
	conf.Options().CachePath, conf.Options().ReadOnly = b.TempDir(), false
	img := image.NewRGBA(image.Rect(0, 0, 2048, 1536))
	for i := range img.Pix {
		img.Pix[i] = byte(i/4 + i/8192)
	}
	var buf bytes.Buffer
	require.NoError(b, jpeg.Encode(&buf, img, nil))
	f, err := os.CreateTemp(b.TempDir(), "source-*.jpg")
	require.NoError(b, err)
	defer f.Close()
	_, err = f.Write(buf.Bytes())
	require.NoError(b, err)
	hash := sha256.Sum256(buf.Bytes())
	v := entity.NewAssetVersion(rnd.GenerateUID(entity.AssetUID), 1)
	v.FileSize, v.FileHash, v.MimeType, v.FileName = int64(buf.Len()), hex.EncodeToString(hash[:]), "image/jpeg", "photo.jpg"
	_, err = f.Seek(0, io.SeekStart)
	require.NoError(b, err)
	want := assetPreview(b.Context(), f, v, true)
	require.NotEmpty(b, want)
	for _, name := range []string{"Decode", "Disk"} {
		b.Run(name, func(b *testing.B) {
			b.ReportAllocs()
			for b.Loop() {
				var src io.Reader = f
				if name == "Decode" {
					src = bytes.NewReader(buf.Bytes())
				}
				if !bytes.Equal(want, assetPreview(b.Context(), src, v, true)) {
					b.Fatal("preview mismatch")
				}
			}
		})
	}
}
