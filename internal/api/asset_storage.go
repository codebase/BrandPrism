package api

import (
	"context"
	"errors"
	"math"
	"net/http"
	"os"
	"path/filepath"

	"github.com/gin-gonic/gin"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/photoprism/get"
)

// Versions counts distinct stored files. Restoring a version creates a new
// revision record that references the original file without consuming space.
type assetStorageUsage struct {
	Versions      int64 `json:"Versions" format:"int64"`
	Bytes         int64 `json:"Bytes" format:"int64"`
	CurrentBytes  int64 `json:"CurrentBytes" format:"int64"`
	RetainedBytes int64 `json:"RetainedBytes" format:"int64"`
	// Recorded size of distinct S3 objects, including retained revisions.
	S3Bytes int64 `json:"S3Bytes" format:"int64"`
	// Measured size of distinct local files, including retained revisions.
	LocalBytes int64 `json:"LocalBytes" format:"int64"`
	// Destination for new uploads. Existing files may still use either backend.
	Backend string `json:"Backend"`
}

// AssetStorage reports local file sizes and recorded object sizes for the managed library.
//
// @Summary Show managed file storage including retained revisions
// @Tags Assets
// @Success 200 {object} assetStorageUsage
// @Failure 401,403 "Administrator access required"
// @Failure 500 "Storage unavailable"
// @Router /api/v1/assets/storage [get]
func AssetStorage(router *gin.RouterGroup) {
	router.GET("/assets/storage", func(c *gin.Context) {
		c.Header("Cache-Control", "private, no-store")
		conf := get.Config()
		if conf.Public() || conf.Portal() || conf.DisableSettings() {
			AbortForbidden(c)
			return
		}
		s := Auth(c, acl.ResourceConfig, acl.ActionManage)
		if s.Abort(c) {
			return
		}
		if !s.IsRegistered() || !s.GetUser().IsAdmin() || s.HasClient() || s.HasScope() || !assetManager(s) {
			AbortForbidden(c)
			return
		}
		usage, err := measureAssetStorage(c.Request.Context())
		if err != nil {
			AbortUnexpectedError(c)
			return
		}
		usage.LocalBytes = usage.Bytes - usage.S3Bytes
		usage.Backend = assetBackend()
		c.JSON(http.StatusOK, usage)
	})
}

// measureAssetStorage aggregates unique managed files, including remote-only libraries.
// Count remote sizes from the revision index to avoid a network call per object.
func measureAssetStorage(ctx context.Context) (usage assetStorageUsage, err error) {
	// Opening the normal upload root creates it. A read-only library with no
	// managed uploads should still return zero without creating directories.
	base := filepath.Join(get.Config().StoragePath(), "managed-assets")
	var root *os.Root
	if _, err = os.Lstat(base); err == nil {
		root, err = assetRoot()
		if err != nil {
			return usage, err
		}
		defer root.Close()
	} else if !errors.Is(err, os.ErrNotExist) {
		return usage, err
	}

	// Count each blob once. If there is a restored reference to the same
	// file, the current reference wins. Archived files still occupy storage.
	rows, err := entity.Db().WithContext(ctx).Table("asset_versions AS v").
		Select(`v.asset_id, v.storage_path, MIN(COALESCE(v.file_size,0)), MAX(COALESCE(v.file_size,0)),
			MAX(CASE WHEN a.deleted_at IS NULL AND a.version_uid = v.version_uid
				AND a.version = v.version_number THEN 1 ELSE 0 END)`).
		Joins("JOIN assets AS a ON a.asset_uid = v.asset_id").
		Where("v.version_number > 0 AND v.version_number <= a.version AND v.storage_path <> ''").
		Group("v.asset_id, v.storage_path").Rows()
	if err != nil {
		return usage, err
	}
	defer rows.Close()
	for rows.Next() {
		var v entity.AssetVersion
		var current int
		var smallest, size int64
		if err = rows.Scan(&v.AssetID, &v.StoragePath, &smallest, &size, &current); err != nil {
			return usage, err
		}
		name, e := assetPath(&v)
		if e != nil {
			continue
		}
		remote := isS3Asset(&v)
		if remote {
			if smallest != size || size <= 0 {
				return usage, errors.New("invalid managed S3 object size")
			}
		} else {
			if root == nil {
				continue
			}
			// Do not follow symlinks or count directories, missing blobs or
			// unreferenced files that happen to be under managed-assets.
			dir, e := root.Lstat(v.AssetID)
			if errors.Is(e, os.ErrNotExist) || e == nil && !dir.IsDir() {
				continue
			} else if e != nil {
				return usage, e
			}
			info, e := root.Lstat(name)
			if errors.Is(e, os.ErrNotExist) || e == nil && (!info.Mode().IsRegular() || info.Size() <= 0) {
				continue
			} else if e != nil {
				return usage, e
			}
			size = info.Size()
		}
		if size > math.MaxInt64-usage.Bytes {
			return usage, errors.New("managed storage size overflow")
		}
		if remote {
			usage.S3Bytes += size
		}
		usage.Versions++
		usage.Bytes += size
		if current == 1 {
			usage.CurrentBytes += size
		} else {
			usage.RetainedBytes += size
		}
	}
	return usage, rows.Err()
}
