package api

import (
	"context"
	"encoding/hex"
	"errors"
	"io"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/photoprism/photoprism/internal/assetstore"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// Old revisions keep their local UID. S3 references bind the same immutable
// UID to a specific store so an endpoint change cannot silently redirect I/O.
const s3AssetPrefix = "s3-"

var errAssetBackend = errors.New("managed storage unavailable")
var s3UploadSlots = make(chan struct{}, 3)

// assetBackend describes the destination for new uploads without revealing configuration.
func assetBackend() string {
	store, err := assetstore.Current()
	if err != nil {
		return "unavailable"
	}
	return store.Backend
}

// hasObjectStorage guards exports against omitting an unmounted or misconfigured vault.
func hasObjectStorage() bool {
	store, err := assetstore.Current()
	return err != nil || store.Binding() != ""
}

// isS3Asset identifies remote references even when the configured backend is local.
func isS3Asset(v *entity.AssetVersion) bool {
	return strings.HasPrefix(v.StoragePath, s3AssetPrefix)
}

// assetLocator validates persisted references before deriving file names or object keys.
func assetLocator(v *entity.AssetVersion) (binding, id string, err error) {
	if !rnd.IsUID(v.AssetID, entity.AssetUID) {
		return "", "", errAssetInput
	}
	id = v.StoragePath
	if isS3Asset(v) {
		binding, id, _ = strings.Cut(strings.TrimPrefix(id, s3AssetPrefix), "-")
		if len(binding) != 32 || binding != strings.ToLower(binding) {
			return "", "", errAssetInput
		}
		if _, e := hex.DecodeString(binding); e != nil {
			return "", "", errAssetInput
		}
	}
	if !rnd.IsUID(id, entity.AssetVersionUID) {
		return "", "", errAssetInput
	}
	return binding, id, nil
}

// assetPath returns a validated, storage-specific identity for backup and reference counting.
func assetPath(v *entity.AssetVersion) (string, error) {
	if _, _, err := assetLocator(v); err != nil {
		return "", err
	}
	return filepath.Join(v.AssetID, v.StoragePath), nil
}

// remoteAssetStore resolves only the bucket/prefix originally used for this version.
func remoteAssetStore(v *entity.AssetVersion) (*assetstore.Store, string, error) {
	binding, id, err := assetLocator(v)
	if err != nil || binding == "" {
		return nil, "", errAssetInput
	}
	store, err := assetstore.Current()
	if err != nil || store.Binding() != binding {
		return nil, "", errAssetBackend
	}
	return store, v.AssetID + "/" + id, nil
}

// remoteAssetReader marks a validated, immutable remote revision for derivative caching.
type remoteAssetReader struct{ assetstore.Reader }

// assetBlobContext is always called after the caller's authorization checks.
// Remote errors must never become public object URLs, credentials or a local fallback.
func assetBlobContext(ctx context.Context, v *entity.AssetVersion) (assetstore.Reader, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if !isS3Asset(v) {
		return openLocalAsset(v)
	}
	store, key, err := remoteAssetStore(v)
	if err != nil {
		return nil, err
	}
	reader, err := store.Open(ctx, key, v.FileSize, v.FileHash)
	if err != nil {
		return nil, errAssetBackend
	}
	return &remoteAssetReader{reader}, nil
}

// deleteRemoteBlob uses an independent cleanup deadline even when the uploader disconnects.
func deleteRemoteBlob(store *assetstore.Store, key string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if store.Delete(ctx, key) != nil {
		return errAssetBackend
	}
	return nil
}

// removeAssetBlob is for unreferenced blobs after a successful database commit.
func removeAssetBlob(v *entity.AssetVersion) error {
	if isS3Asset(v) {
		store, key, err := remoteAssetStore(v)
		if err != nil {
			return err
		}
		return deleteRemoteBlob(store, key)
	}
	name, err := assetPath(v)
	if err != nil {
		return err
	}
	root, err := assetRoot()
	if err != nil {
		return err
	}
	defer root.Close()
	return root.Remove(name)
}

// saveAssetBlobContext stages a bounded, validated file before publishing it.
// Only a confirmed upload transfers ownership of the remote cleanup to the caller.
func saveAssetBlobContext(ctx context.Context, v *entity.AssetVersion, src io.Reader, sourceHash string) (func(), error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	store, err := assetstore.Current()
	if err != nil {
		return nil, errAssetBackend
	}
	if store.Backend == "local" {
		return saveLocalAssetBlob(v, src, sourceHash)
	}
	if store.Backend != "s3" || store.Binding() == "" {
		return nil, errAssetBackend
	}
	select {
	case s3UploadSlots <- struct{}{}:
		defer func() { <-s3UploadSlots }()
	default:
		return nil, errAssetBackend
	}
	discard, err := saveLocalAssetBlob(v, src, sourceHash)
	if err != nil {
		return nil, err
	}
	defer discard()
	file, err := openLocalAsset(v)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	key := v.AssetID + "/" + v.VersionUID
	if err = store.Put(ctx, key, file, v.FileSize, v.FileHash); err != nil {
		return nil, errAssetBackend
	}
	v.StoragePath = s3AssetPrefix + store.Binding() + "-" + v.VersionUID
	cleanup := sync.OnceFunc(func() {
		if deleteRemoteBlob(store, key) != nil {
			log.Warn("assets: could not remove uncommitted S3 object")
		}
	})
	if err = ctx.Err(); err != nil {
		cleanup()
		return nil, err
	}
	return cleanup, nil
}
