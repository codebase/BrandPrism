package api

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"image/png"
	"io"
	"net/http"
	"sync"

	"github.com/gin-gonic/gin"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/thumb"
	"github.com/photoprism/photoprism/pkg/fs"
	"github.com/photoprism/photoprism/pkg/rnd"
)

const (
	assetThumbnailEdge      = 128
	assetComparisonEdge     = 720
	assetThumbnailMaxBytes  = 32 << 20
	assetThumbnailMaxPixels = 20_000_000
)

// Cache only small, re-encoded PNGs. Each request still resolves the
// current version, file and permissions. Never cache a session or a grant.
type assetThumbnailEntry struct {
	version, digest string
	data            []byte
}
type assetThumbnailStore struct {
	mu    sync.Mutex
	items [256]assetThumbnailEntry
	next  int
}

func (t *assetThumbnailStore) lookup(v *entity.AssetVersion) []byte {
	t.mu.Lock()
	defer t.mu.Unlock()
	for i := range t.items {
		entry := &t.items[i]
		if entry.version == v.VersionUID && entry.digest == v.FileHash {
			return entry.data
		}
	}
	return nil
}

func (t *assetThumbnailStore) remember(v *entity.AssetVersion, data []byte) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.items[t.next] = assetThumbnailEntry{v.VersionUID, v.FileHash, data}
	t.next = (t.next + 1) % len(t.items)
}

var assetThumbnails assetThumbnailStore
var assetDecodeSlots = make(chan struct{}, 2)

func assetThumbnail(ctx context.Context, src io.Reader, v *entity.AssetVersion) []byte {
	return assetPreview(ctx, src, v, false)
}

// assetPreview caches only small PNGs in memory. Both preview sizes can reuse disk entries.
func assetPreview(ctx context.Context, src io.Reader, v *entity.AssetVersion, compare bool) []byte {
	if ctx.Err() != nil || v.FileSize < 1 || v.FileSize > assetThumbnailMaxBytes || len(v.FileHash) != 64 {
		return nil
	}
	switch v.MimeType {
	case "image/jpeg", "image/png", "image/gif", "image/webp":
	default:
		return nil
	}
	if !compare {
		if hit := assetThumbnails.lookup(v); hit != nil {
			return hit
		}
	}
	variant := "list"
	if compare {
		variant = "compare"
	}
	entry := derivativeCache(src, v, variant)
	if hit := entry.load(); hit != nil {
		if !compare {
			assetThumbnails.remember(v, hit)
		}
		return hit
	}
	release, err := acquireAssetDecode(ctx)
	if err != nil {
		return nil
	}
	defer release()
	if !compare {
		if hit := assetThumbnails.lookup(v); hit != nil {
			return hit
		}
	}

	// Check the actual format and geometry before decoding any pixels. The
	// shared file decoder also enforces the installation's decode memory budget.
	data := make([]byte, v.FileSize)
	if _, err := io.ReadFull(src, data); err != nil || http.DetectContentType(data) != v.MimeType {
		return nil
	}
	digest := sha256.Sum256(data)
	if hex.EncodeToString(digest[:]) != v.FileHash {
		return nil
	}
	cfg, _, err := fs.DecodeImageConfigData(data)
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > 32768 || cfg.Height > 32768 || cfg.Width*cfg.Height > assetThumbnailMaxPixels || ctx.Err() != nil {
		return nil
	}
	img, _, err := fs.DecodeImageData(data)
	if err != nil || ctx.Err() != nil {
		return nil
	}
	edge, limit := assetThumbnailEdge, 128<<10
	if compare {
		edge, limit = min(assetComparisonEdge, max(cfg.Width, cfg.Height)), 3<<20
	}
	scaled := thumb.Resample(img, edge, edge, thumb.ResampleFit)
	var output bytes.Buffer
	encoder := png.Encoder{CompressionLevel: png.BestSpeed}
	if err := encoder.Encode(&output, scaled); err != nil || output.Len() > limit || ctx.Err() != nil {
		return nil
	}
	encoded := output.Bytes()
	entry.store(encoded)
	if !compare {
		assetThumbnails.remember(v, encoded)
	}
	return encoded
}

// GetAssetThumbnail serves only the current authorized raster revision in Managed Files.
// A thumbnail must not generate a download audit event or return the original bytes.
//
// @Summary Preview a managed file in the library
// @Tags Assets
// @Param uid path string true "Asset UID"
// @Param version query string true "Current version UID"
// @Param size query int false "128 for the list, 720 to compare current review options"
// @Produce image/png
// @Success 200 {file} image/png
// @Success 204 "Preview unavailable"
// @Router /api/v1/assets/{uid}/thumbnail [get]
func GetAssetThumbnail(router *gin.RouterGroup) {
	router.GET("/assets/:uid/thumbnail", func(c *gin.Context) {
		c.Header("Cache-Control", "private, no-store")
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("Content-Security-Policy", "default-src 'none'; sandbox")
		s := assetSession(c, acl.ActionDownload)
		if s == nil {
			return
		}
		id := c.Query("version")
		size := c.DefaultQuery("size", "128")
		compare := size == "720"
		if (!compare && size != "128") || !rnd.IsUID(id, entity.AssetVersionUID) || !rnd.IsUID(c.Param("uid"), entity.AssetUID) {
			assetError(c, errAssetInput)
			return
		}
		a, v, err := downloadableAsset(c, s)
		if err != nil {
			assetError(c, err)
			return
		}
		if a.VersionUID != id || v.VersionNumber != a.Version || a.FileHash != v.FileHash || a.FileSize != v.FileSize {
			c.Status(http.StatusNoContent)
			return
		}
		item := describeAsset(*a, s)
		if compare && (!reviewAccess(s) || !reviewMatch(&item, v)) {
			c.Status(http.StatusNoContent)
			return
		}
		file, err := assetBlobContext(c.Request.Context(), v)
		if err != nil {
			assetError(c, err)
			return
		}
		defer file.Close()
		ctx := c.Request.Context()
		preview := assetPreview(ctx, file, v, compare)
		if len(preview) == 0 || ctx.Err() != nil {
			c.Status(http.StatusNoContent)
			return
		}

		// While a decode was queued the owner may have changed usage, removed
		// the asset, or replaced the file. Never show a superseded thumbnail.
		var current entity.Asset
		if err := visibleAssets(entity.Db().WithContext(ctx), s).Where("asset_uid = ? AND version_uid = ?", a.AssetUID, id).Take(&current).Error; err != nil {
			c.Status(http.StatusNoContent)
			return
		}
		item = describeAsset(current, s)
		if !item.CanDownload || (compare && !reviewMatch(&item, v)) {
			c.Status(http.StatusNoContent)
			return
		}
		c.Data(http.StatusOK, "image/png", preview)
	})
}
