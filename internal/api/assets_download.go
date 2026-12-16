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
	"mime"
	"net/http"
	"path/filepath"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/internal/thumb"
)

// Version IDs are always resolved within the selected asset. Approved exports
// require current approval. Logo previews can also accept published revisions.
func downloadableAsset(c *gin.Context, s *entity.Session) (*entity.Asset, *entity.AssetVersion, error) {
	var a entity.Asset
	db := entity.Db()
	if err := visibleAssets(db, s).Where("asset_uid = ?", c.Param("uid")).First(&a).Error; err != nil {
		return nil, nil, err
	}
	if !describeAsset(a, s).CanDownload {
		return nil, nil, errAssetDenied
	}
	id := c.DefaultQuery("version", a.VersionUID)
	if c.Query("approved") == "true" {
		published := c.Query("allow_published") == "true" && a.ApprovalState == entity.ApprovalStatePublished
		if id != a.VersionUID || (a.ApprovalState != entity.ApprovalStateApproved && !published) {
			return nil, nil, errAssetConflict
		}
	}
	if id != a.VersionUID && !assetManager(s) {
		return nil, nil, errAssetDenied
	}
	var v entity.AssetVersion
	if err := db.Where("asset_id = ? AND version_uid = ?", a.AssetUID, id).First(&v).Error; err != nil {
		return nil, nil, err
	}
	return &a, &v, nil
}

// renderAsset returns a verified cached JPEG or re-encodes a bounded raster source.
// A failed conversion never falls back to sending the original file.
func renderAsset(ctx context.Context, src io.ReadSeeker, v *entity.AssetVersion, preset entity.RenditionPreset) (*entity.AssetRendition, []byte, error) {
	var width, height int
	switch preset {
	case entity.RenditionSmall:
		width, height = 240, 240
	case entity.RenditionMedium:
		width, height = 800, 600
	case entity.RenditionLarge:
		width, height = 1920, 1080
	default:
		return nil, nil, errAssetInput
	}
	var config func(io.Reader) (image.Config, error)
	var decode func(io.Reader) (image.Image, error)
	switch strings.ToLower(filepath.Ext(v.FileName)) {
	case ".jpg", ".jpeg":
		config, decode = jpeg.DecodeConfig, jpeg.Decode
	case ".png":
		config, decode = png.DecodeConfig, png.Decode
	default:
		return nil, nil, errAssetInput
	}
	if v.FileSize < 1 || v.FileSize > 64<<20 {
		return nil, nil, errAssetLarge
	}
	entry := derivativeCache(src, v, "jpeg-"+string(preset))
	if data := entry.load(); data != nil {
		if cfg, err := jpeg.DecodeConfig(bytes.NewReader(data)); err == nil && cfg.Width <= width && cfg.Height <= height {
			return describeRendition(v, preset, cfg.Width, cfg.Height, data), data, nil
		}
	}
	release, err := acquireAssetDecode(ctx)
	if err != nil {
		return nil, nil, err
	}
	defer release()
	if err := verifiedAssetSource(ctx, src, v); err != nil {
		return nil, nil, err
	}
	info, err := config(src)
	if err != nil || info.Width < 1 || info.Height < 1 || info.Width > 32768 || info.Height > 32768 || info.Width*info.Height > 32_000_000 {
		return nil, nil, errAssetInput
	}
	if _, err = src.Seek(0, io.SeekStart); err != nil {
		return nil, nil, err
	}
	img, err := decode(src)
	if err != nil {
		return nil, nil, errAssetInput
	}
	scaled := thumb.Resample(img, width, height, thumb.ResampleFit)
	buf := new(bytes.Buffer)
	if err = jpeg.Encode(buf, scaled, &jpeg.Options{Quality: 90}); err != nil {
		return nil, nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, nil, err
	}
	entry.store(buf.Bytes())
	return describeRendition(v, preset, scaled.Bounds().Dx(), scaled.Bounds().Dy(), buf.Bytes()), buf.Bytes(), nil
}

// describeRendition computes the same metadata for fresh and cached JPEGs.
func describeRendition(v *entity.AssetVersion, preset entity.RenditionPreset, width, height int, data []byte) *entity.AssetRendition {
	r := entity.NewAssetRendition(v.AssetID, preset)
	r.VersionID = v.VersionUID
	r.Width, r.Height = width, height
	r.FileSize = int64(len(data))
	r.MimeType = "image/jpeg"
	hash := sha256.Sum256(data)
	r.FileHash = hex.EncodeToString(hash[:])
	return r
}

// DownloadAsset returns a controlled attachment, never arbitrary inline content.
//
// @Summary Download a managed revision or JPEG rendition
// @Tags Assets
// @Produce application/octet-stream
// @Param uid path string true "Asset UID"
// @Param version query string false "Version UID, defaults to current"
// @Param approved query bool false "Require current approval"
// @Param allow_published query bool false "Also accept published files when checking current approval"
// @Param size query string false "small, medium, large for JPEG/PNG, or full"
// @Success 200 {file} application/octet-stream
// @Router /api/v1/assets/{uid}/download [get]
func DownloadAsset(router *gin.RouterGroup) {
	router.GET("/assets/:uid/download", func(c *gin.Context) {
		s := assetSession(c, acl.ActionDownload)
		if s == nil {
			return
		}
		a, v, err := downloadableAsset(c, s)
		if err != nil {
			assetError(c, err)
			return
		}
		file, err := assetBlobContext(c.Request.Context(), v)
		if err != nil {
			assetError(c, err)
			return
		}
		defer file.Close()
		name := v.FileName
		var stream io.ReadSeeker = file
		preset := entity.RenditionPreset(c.DefaultQuery("size", "full"))
		if preset != entity.RenditionFull {
			_, data, e := renderAsset(c.Request.Context(), file, v, preset)
			if e != nil {
				assetError(c, e)
				return
			}
			if _, check, err := downloadableAsset(c, s); err != nil || check.VersionUID != v.VersionUID || check.FileHash != v.FileHash {
				assetError(c, errAssetDenied)
				return
			}
			name = strings.TrimSuffix(name, filepath.Ext(name)) + "_" + string(preset) + ".jpg"
			stream = bytes.NewReader(data)
		}
		if !get.Config().ReadOnly() {
			a.Version = v.VersionNumber
			if err = assetEvent(entity.Db(), s, a, "downloaded", string(preset)); err != nil {
				assetError(c, err)
				return
			}
		}
		c.Header("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("Content-Security-Policy", "sandbox; default-src 'none'")
		c.Header("Content-Type", "application/octet-stream")
		http.ServeContent(c.Writer, c.Request, name, v.CreatedAt, stream)
	})
}

// GetAssetRenditions lists the generated presets of the current revision.
//
// @Summary List asset renditions
// @Tags Assets
// @Param uid path string true "Asset UID"
// @Success 200 {array} entity.AssetRendition
// @Router /api/v1/assets/{uid}/renditions [get]
func GetAssetRenditions(router *gin.RouterGroup) {
	router.GET("/assets/:uid/renditions", func(c *gin.Context) {
		s := assetSession(c, acl.ActionView)
		if s == nil {
			return
		}
		_, v, err := downloadableAsset(c, s)
		if err != nil {
			assetError(c, err)
			return
		}
		var result []entity.AssetRendition
		if err = entity.Db().Where("asset_id = ? AND version_id = ?", v.AssetID, v.VersionUID).Find(&result).Error; err != nil {
			assetError(c, err)
			return
		}
		c.JSON(http.StatusOK, result)
	})
}

// CreateAssetRendition records a verified preset for subsequent on-demand downloads.
//
// @Summary Generate a rendition
// @Tags Assets
// @Param uid path string true "Asset UID"
// @Param preset body object true "Preset (small, medium, large)"
// @Success 200 {object} entity.AssetRendition
// @Router /api/v1/assets/{uid}/renditions [post]
func CreateAssetRendition(router *gin.RouterGroup) {
	router.POST("/assets/:uid/renditions", func(c *gin.Context) {
		s := assetSession(c, acl.ActionCreate)
		if s == nil {
			return
		}
		a, v, err := downloadableAsset(c, s)
		if err != nil {
			assetError(c, err)
			return
		}
		if !describeAsset(*a, s).CanEdit {
			AbortForbidden(c)
			return
		}
		var request struct{ Preset entity.RenditionPreset }
		if readAssetJSON(c, &request) != nil {
			assetError(c, errAssetInput)
			return
		}
		file, err := assetBlobContext(c.Request.Context(), v)
		if err != nil {
			assetError(c, err)
			return
		}
		defer file.Close()
		generated, _, err := renderAsset(c.Request.Context(), file, v, request.Preset)
		if err != nil {
			assetError(c, err)
			return
		}
		current, check, err := downloadableAsset(c, s)
		if err != nil || check.VersionUID != v.VersionUID || check.FileHash != v.FileHash || !describeAsset(*current, s).CanEdit {
			assetError(c, errAssetDenied)
			return
		}
		var result entity.AssetRendition
		if err = entity.Db().Where("asset_id = ? AND version_id = ? AND preset = ?", v.AssetID, v.VersionUID, request.Preset).Attrs(generated).FirstOrCreate(&result).Error; err != nil {
			assetError(c, err)
			return
		}
		c.JSON(http.StatusOK, result)
	})
}
