package api

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"mime"
	"net/http"
	"path"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/internal/server/limiter"
	"github.com/photoprism/photoprism/pkg/clean"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// AssetLinks registers the private management routes and a single-purpose
// attachment endpoint. A download never creates a user session.
func AssetLinks(router *gin.RouterGroup) {
	router.GET("/assets/:uid/links", listAssetLinks)
	router.POST("/assets/:uid/links", createAssetLink)
	router.DELETE("/assets/:uid/links/:link", deleteAssetLink)
	router.GET("/public/asset-links/:token", downloadAssetLink)
}

// Revoke in the same transaction as an approval withdrawal, replacement,
// restore or archive. Reapproving the same bytes cannot resurrect a URL.
func revokeAssetLinks(tx *gorm.DB, uid string) error {
	return tx.Where("asset_uid = ?", uid).Delete(&entity.AssetLink{}).Error
}

func assetLinkHeaders(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	c.Header("Referrer-Policy", "no-referrer")
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("X-Robots-Tag", "noindex, nofollow")
}

func assetLinkManager(c *gin.Context) *entity.Session {
	assetLinkHeaders(c)
	s := assetSession(c, acl.ActionShare)
	if s == nil {
		return nil
	}
	if !assetManager(s) || !assetGrant(s, acl.ActionShare) || !rnd.IsUID(c.Param("uid"), entity.AssetUID) {
		AbortForbidden(c)
		return nil
	}
	return s
}

// @Summary List active managed asset links without their download tokens
// @Tags Assets
// @Param uid path string true "Asset UID"
// @Param count query int false "Maximum results, 1 to 1000" default(100)
// @Param offset query int false "Result offset, zero or greater" default(0)
// @Success 200 {array} entity.AssetLink
// @Router /api/v1/assets/{uid}/links [get]
func listAssetLinks(c *gin.Context) {
	if assetLinkManager(c) == nil {
		return
	}
	count, e1 := strconv.Atoi(c.DefaultQuery("count", "100"))
	offset, e2 := strconv.Atoi(c.DefaultQuery("offset", "0"))
	if e1 != nil || e2 != nil || count < 1 || count > 1000 || offset < 0 {
		assetError(c, errAssetInput)
		return
	}
	var links []entity.AssetLink
	err := entity.Db().Where("asset_uid = ? AND expires_at > ?", c.Param("uid"), time.Now().UTC()).Order("created_at DESC, link_uid DESC").Limit(count).Offset(offset).Find(&links).Error
	if err != nil {
		assetError(c, err)
		return
	}
	c.JSON(http.StatusOK, links)
}

func assetLinkHash(token string) string {
	digest := sha256.Sum256([]byte(token))
	return hex.EncodeToString(digest[:])
}

func assetSharingEnabled() bool {
	conf := get.Config()
	return !conf.Public() && !conf.Portal() && featureShare.Enabled() && conf.Settings().DownloadEnabled() && conf.Settings().Download.Originals
}

func assetLinkRevision(db *gorm.DB, a *entity.Asset) (*entity.AssetVersion, error) {
	if a.Deleted() || a.ApprovalState != entity.ApprovalStateApproved || assetExpired(a) || a.Version <= 0 || !rnd.IsUID(a.VersionUID, entity.AssetVersionUID) {
		return nil, errAssetDenied
	}
	if a.ExpiresAt != "" {
		if _, err := time.Parse(time.DateOnly, a.ExpiresAt); err != nil {
			return nil, errAssetDenied
		}
	}
	var v entity.AssetVersion
	if err := db.Where("asset_id = ? AND version_uid = ? AND version_number = ?", a.AssetUID, a.VersionUID, a.Version).First(&v).Error; err != nil {
		return nil, err
	}
	if v.FileName != a.FileName || v.FileSize <= 0 || v.FileSize != a.FileSize || v.FileHash != a.FileHash || len(v.FileHash) != 64 || !clean.PortableName(v.FileName) {
		return nil, errAssetDenied
	}
	return &v, nil
}

type assetLinkRequest struct {
	Version int
	Days    int
}
type assetLinkResult struct {
	entity.AssetLink
	Path string
}

// @Summary Issue a one-time-visible link to the approved revision
// @Tags Assets
// @Param uid path string true "Asset UID"
// @Param link body assetLinkRequest true "Current version and lifetime of 1 to 30 days"
// @Success 201 {object} assetLinkResult
// @Router /api/v1/assets/{uid}/links [post]
func createAssetLink(c *gin.Context) {
	s := assetLinkManager(c)
	if s == nil {
		return
	}
	if !assetSharingEnabled() || !assetGrant(s, acl.ActionDownload) {
		AbortForbidden(c)
		return
	}
	var req assetLinkRequest
	if readAssetJSON(c, &req) != nil || req.Version < 1 || req.Days < 1 || req.Days > 30 {
		assetError(c, errAssetInput)
		return
	}
	var secret [32]byte
	rand.Read(secret[:])
	token := base64.RawURLEncoding.EncodeToString(secret[:])
	now := time.Now().UTC()
	link := entity.AssetLink{LinkUID: rnd.GenerateUID(entity.LinkUID), AssetUID: c.Param("uid"), Version: req.Version, TokenHash: assetLinkHash(token), CreatedBy: s.UserUID, CreatedAt: now, ExpiresAt: now.AddDate(0, 0, req.Days)}
	err := entity.Db().Transaction(func(tx *gorm.DB) error {
		var a entity.Asset
		if e := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("asset_uid = ?", link.AssetUID).First(&a).Error; e != nil {
			return e
		}
		if a.Version != req.Version {
			return errAssetConflict
		}
		v, e := assetLinkRevision(tx, &a)
		if e != nil {
			return e
		}
		file, e := assetBlob(v)
		if e != nil {
			return e
		}
		_ = file.Close()
		link.VersionUID = v.VersionUID
		// A date-only licence covers the entire UTC date.
		if a.ExpiresAt != "" {
			last, _ := time.Parse(time.DateOnly, a.ExpiresAt)
			if end := last.AddDate(0, 0, 1); end.Before(link.ExpiresAt) {
				link.ExpiresAt = end
			}
		}
		if e = tx.Create(&link).Error; e != nil {
			return e
		}
		return assetEvent(tx, s, &a, "shared", "Download expires "+link.ExpiresAt.Format(time.RFC3339))
	})
	if err != nil {
		assetError(c, err)
		return
	}
	c.JSON(http.StatusCreated, assetLinkResult{AssetLink: link, Path: path.Join(get.Config().ApiUri(), "public/asset-links", token)})
}

// @Summary Revoke a download link
// @Tags Assets
// @Param uid path string true "Asset UID"
// @Param link path string true "Link UID"
// @Success 204
// @Router /api/v1/assets/{uid}/links/{link} [delete]
func deleteAssetLink(c *gin.Context) {
	s := assetLinkManager(c)
	if s == nil {
		return
	}
	uid, id := c.Param("uid"), c.Param("link")
	if !rnd.IsUID(id, entity.LinkUID) {
		AbortEntityNotFound(c)
		return
	}
	err := entity.Db().Transaction(func(tx *gorm.DB) error {
		var a entity.Asset
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("asset_uid = ?", uid).First(&a).Error; err != nil {
			return err
		}
		result := tx.Where("asset_uid = ? AND link_uid = ?", uid, id).Delete(&entity.AssetLink{})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return gorm.ErrRecordNotFound
		}
		return assetEvent(tx, s, &a, "revoked", "Download link revoked")
	})
	if err != nil {
		assetError(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

// @Summary Download one shared, approved revision
// @Tags Assets
// @Param token path string true "Opaque share token"
// @Success 200 {file} file
// @Failure 404 "Unavailable"
// @Router /api/v1/public/asset-links/{token} [get]
func downloadAssetLink(c *gin.Context) {
	assetLinkHeaders(c)
	c.Header("Content-Security-Policy", "default-src 'none'; sandbox")
	deny := func() { c.AbortWithStatus(http.StatusNotFound) }
	if !assetSharingEnabled() {
		deny()
		return
	}
	budget := limiter.Authorize.Request(ClientIP(c))
	if !budget.Allow() {
		limiter.AbortJSON(c)
		return
	}
	token := c.Param("token")
	if len(token) != base64.RawURLEncoding.EncodedLen(32) {
		deny()
		return
	}
	hash := assetLinkHash(token)
	var link entity.AssetLink
	db := entity.Db()
	if db.Where("token_hash = ?", hash).First(&link).Error != nil || subtle.ConstantTimeCompare([]byte(hash), []byte(link.TokenHash)) != 1 || !time.Now().UTC().Before(link.ExpiresAt) {
		deny()
		return
	}
	var a entity.Asset
	if db.Where("asset_uid = ? AND version_uid = ? AND version = ?", link.AssetUID, link.VersionUID, link.Version).First(&a).Error != nil {
		deny()
		return
	}
	v, err := assetLinkRevision(db, &a)
	if err != nil {
		deny()
		return
	}
	f, err := assetBlob(v)
	if err != nil {
		deny()
		return
	}
	defer f.Close()
	budget.Success()
	c.Header("Content-Type", "application/octet-stream")
	c.Header("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": v.FileName}))
	http.ServeContent(c.Writer, c.Request, "", time.Time{}, f)
}
