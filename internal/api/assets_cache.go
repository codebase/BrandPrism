package api

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/pkg/fs"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// assetCacheEntry uses direct-mapped slots. Collisions replace derivatives, never originals.
// Authorization and the current revision are checked outside this disposable cache.
type assetCacheEntry struct {
	dir, slot, mime string
	key             [32]byte
	limit           int64
	writable        bool
}

// derivativeCache selects a bounded slot for this exact library, revision and transformation.
func derivativeCache(src io.Reader, v *entity.AssetVersion, variant string) assetCacheEntry {
	if _, ok := src.(*remoteAssetReader); ok && isS3Asset(v) && len(v.FileHash) == 64 && v.VersionUID != "" {
		// The store already checked the immutable object's size and SHA-256.
		conf := get.Config()
		return newAssetCacheEntry(conf.CachePath(), v, variant, time.Time{}, !conf.ReadOnly())
	}
	f, ok := src.(*os.File)
	if !ok || len(v.FileHash) != 64 || v.VersionUID == "" || v.AssetID == "" {
		return assetCacheEntry{}
	}
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() != v.FileSize {
		return assetCacheEntry{}
	}
	conf := get.Config()
	return newAssetCacheEntry(conf.CachePath(), v, variant, info.ModTime(), !conf.ReadOnly())
}

// newAssetCacheEntry keeps display, comparison and export files in separate budgets.
func newAssetCacheEntry(base string, v *entity.AssetVersion, variant string, modified time.Time, writable bool) assetCacheEntry {
	k := sha256.Sum256([]byte(fmt.Sprintf("v2/%s/%s/%s/%s/%s/%d/%d", v.AssetID, v.VersionUID, v.StoragePath, v.FileHash, variant, v.FileSize, modified.UnixNano())))
	group, slots, limit, mime := "export", 256, 4<<20, "image/jpeg"
	switch variant {
	case "list":
		group, slots, limit, mime = "list", 16384, 128<<10, "image/png"
	case "compare":
		group, slots, limit, mime = "compare", 256, 3<<20, "image/png"
	}
	slot := int(binary.BigEndian.Uint16(k[:2])) % slots
	return assetCacheEntry{dir: filepath.Join(base, "managed-previews"), slot: filepath.Join(group, fmt.Sprintf("%02x", slot>>8), fmt.Sprintf("%02x.bin", slot&255)), mime: mime, key: k, limit: int64(limit), writable: writable}
}

// load reads at most one slot. Invalid files, stale keys and damaged data are misses.
func (e assetCacheEntry) load() []byte {
	if e.dir == "" {
		return nil
	}
	root, err := os.OpenRoot(e.dir)
	if err != nil {
		return nil
	}
	defer root.Close()
	info, err := root.Lstat(e.slot)
	if err != nil || !info.Mode().IsRegular() {
		return nil
	}
	f, err := root.Open(e.slot)
	if err != nil {
		return nil
	}
	defer f.Close()
	// A concurrent store may have replaced the slot after Lstat. Size the
	// single allocation from the open handle, never from the old directory entry.
	info, err = f.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() <= 64 || info.Size() > 64+e.limit {
		return nil
	}
	var header [64]byte
	if _, err := io.ReadFull(f, header[:]); err != nil || !bytes.Equal(e.key[:], header[:32]) {
		return nil
	}
	data := make([]byte, info.Size()-64)
	if _, err = io.ReadFull(f, data); err != nil || http.DetectContentType(data) != e.mime {
		return nil
	}
	sum := sha256.Sum256(data)
	if !bytes.Equal(header[32:], sum[:]) {
		return nil
	}
	return data
}

// store publishes a private derivative atomically. A full or read-only cache is harmless.
func (e assetCacheEntry) store(data []byte) {
	if !e.writable || e.dir == "" || int64(len(data)) > e.limit || http.DetectContentType(data) != e.mime {
		return
	}
	if os.MkdirAll(e.dir, fs.ModeDir&0700) != nil {
		return
	}
	root, err := os.OpenRoot(e.dir)
	if err != nil {
		return
	}
	defer root.Close()
	if root.MkdirAll(filepath.Dir(e.slot), fs.ModeDir&0700) != nil {
		return
	}
	temp := e.slot + "." + rnd.GenerateUID(entity.AssetVersionUID)
	f, err := root.OpenFile(temp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, fs.ModeSecretFile)
	if err != nil {
		return
	}
	defer root.Remove(temp)
	hash := sha256.Sum256(data)
	_, e1 := f.Write(e.key[:])
	_, e2 := f.Write(hash[:])
	_, e3 := f.Write(data)
	if closeErr := f.Close(); e1 == nil && e2 == nil && e3 == nil && closeErr == nil {
		_ = root.Rename(temp, e.slot)
	}
}

// acquireAssetDecode shares a process-wide budget across thumbnails, comparisons and exports.
func acquireAssetDecode(ctx context.Context) (func(), error) {
	timer := time.NewTimer(5 * time.Second)
	defer timer.Stop()
	select {
	case assetDecodeSlots <- struct{}{}:
		release := func() { <-assetDecodeSlots }
		if err := ctx.Err(); err != nil {
			release()
			return nil, err
		}
		return release, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-timer.C:
		return nil, context.DeadlineExceeded
	}
}

// verifiedAssetSource verifies source bytes before a new JPEG enters the cache.
func verifiedAssetSource(ctx context.Context, src io.ReadSeeker, v *entity.AssetVersion) error {
	h := sha256.New()
	if _, err := io.Copy(h, io.LimitReader(src, v.FileSize+1)); err != nil {
		return err
	}
	if hex.EncodeToString(h.Sum(nil)) != v.FileHash {
		return errAssetInput
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	_, err := src.Seek(0, io.SeekStart)
	return err
}
