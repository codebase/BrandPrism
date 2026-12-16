package api

import (
	"crypto/sha1" //nolint:gosec // Existing PhotoPrism original hashes use SHA-1.
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/entity/search"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/pkg/clean"
	"github.com/photoprism/photoprism/pkg/fs"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// The vault is outside originals and never participates in media indexing,
// sidecar discovery, WebDAV or generic file-by-hash downloads.
func assetRoot() (*os.Root, error) {
	conf := get.Config()
	base := filepath.Join(conf.StoragePath(), "managed-assets")
	if err := os.MkdirAll(base, 0700); err != nil {
		return nil, err
	}
	actual, err := filepath.EvalSymlinks(base)
	if err != nil {
		return nil, err
	}
	parent, err := filepath.EvalSymlinks(conf.StoragePath())
	if err != nil || actual != filepath.Join(parent, "managed-assets") {
		return nil, errAssetDenied
	}
	for _, folder := range []string{conf.OriginalsPath(), conf.ImportPath()} {
		if folder == "" {
			continue
		}
		dir, e := filepath.EvalSymlinks(folder)
		if errors.Is(e, os.ErrNotExist) {
			continue
		}
		if e != nil {
			return nil, e
		}
		if rel, e := filepath.Rel(dir, actual); e == nil && (rel == "." || filepath.IsLocal(rel)) {
			return nil, errAssetDenied
		}
	}
	return os.OpenRoot(base)
}

// openLocalAsset validates an immutable local revision or a private staging file.
func openLocalAsset(v *entity.AssetVersion) (*os.File, error) {
	if isS3Asset(v) {
		return nil, errAssetInput
	}
	name, err := assetPath(v)
	if err != nil {
		return nil, err
	}
	root, err := assetRoot()
	if err != nil {
		return nil, err
	}
	defer root.Close()
	if d, e := root.Lstat(v.AssetID); e != nil || !d.IsDir() {
		return nil, gorm.ErrRecordNotFound
	}
	before, e := root.Lstat(name)
	if e != nil || !before.Mode().IsRegular() {
		return nil, gorm.ErrRecordNotFound
	}
	f, err := root.Open(name)
	if err != nil {
		return nil, gorm.ErrRecordNotFound
	}
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || !os.SameFile(before, info) || info.Size() != v.FileSize {
		_ = f.Close()
		return nil, gorm.ErrRecordNotFound
	}
	return f, nil
}

func classifyAsset(name string) (entity.AssetType, string) {
	ext := strings.ToLower(filepath.Ext(name))
	kind := entity.AssetTypeOther
	content, _, _ := mime.ParseMediaType(mime.TypeByExtension(ext))
	if content == "" {
		content = "application/octet-stream"
	}
	switch ext {
	// These formats are previewed by the client. A minimal server image
	// may have no system MIME database for MP4, WebM or WebP.
	case ".mp4", ".m4v":
		return entity.AssetTypeVideo, "video/mp4"
	case ".webm":
		return entity.AssetTypeVideo, "video/webm"
	case ".mov":
		return entity.AssetTypeVideo, "video/quicktime"
	case ".webp":
		return entity.AssetTypeImage, "image/webp"
	case ".mp3":
		return entity.AssetTypeAudio, "audio/mpeg"
	case ".wav":
		return entity.AssetTypeAudio, "audio/wav"
	case ".pdf":
		return entity.AssetTypeDocument, "application/pdf"
	case ".ai", ".svg", ".eps", ".svgz":
		kind = entity.AssetTypeVector
	case ".doc", ".docx", ".odt", ".txt", ".md", ".ppt", ".pptx", ".key", ".xls", ".xlsx", ".ods", ".csv", ".indd", ".sketch", ".fig":
		kind = entity.AssetTypeDocument
	case ".zip", ".tar", ".gz", ".rar", ".7z":
		kind = entity.AssetTypeArchive
	case ".psd", ".psb", ".heic", ".avif", ".tiff", ".dng":
		kind = entity.AssetTypeImage
	default:
		switch strings.SplitN(content, "/", 2)[0] {
		case "image":
			kind = entity.AssetTypeImage
		case "video":
			kind = entity.AssetTypeVideo
		case "audio":
			kind = entity.AssetTypeAudio
		case "text":
			kind = entity.AssetTypeDocument
		}
	}
	return kind, content
}

func assetSizeLimit() int64 {
	conf := get.Config()
	limit := int64(8 << 30)
	for _, n := range []int64{conf.UploadLimitBytes(), conf.OriginalsLimitBytes()} {
		if n > 0 && n < limit {
			limit = n
		}
	}
	return limit
}

// saveLocalAssetBlob stores immutable bytes under server-generated IDs. The returned cleanup
// function removes the new blob if metadata validation or the SQL commit fails.
func saveLocalAssetBlob(v *entity.AssetVersion, src io.Reader, sourceHash string) (func(), error) {
	conf := get.Config()
	if !clean.PortableName(v.FileName) || strings.HasPrefix(v.FileName, ".") || strings.Contains(v.FileName, "/") || strings.TrimSpace(v.FileName) == "" || len(v.FileName) > 255 {
		return nil, errAssetInput
	}
	v.AssetType, v.MimeType = classifyAsset(v.FileName)
	ext := filepath.Ext(v.FileName)
	if conf.UploadAllow().Excludes(ext) || (v.AssetType == entity.AssetTypeArchive && !conf.UploadArchives()) || conf.DisableRaw() && fs.FileType(v.FileName) == fs.ImageRaw {
		return nil, errAssetDenied
	}
	if !rnd.IsUID(v.VersionUID, entity.AssetVersionUID) {
		return nil, errAssetInput
	}
	v.StoragePath = v.VersionUID
	key, err := assetPath(v)
	if err != nil {
		return nil, err
	}
	root, err := assetRoot()
	if err != nil {
		return nil, err
	}
	defer root.Close()
	if err = root.MkdirAll(v.AssetID, 0700); err != nil {
		return nil, err
	}
	out, err := root.OpenFile(key, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return nil, err
	}
	cleanup := func() {
		if dir, e := assetRoot(); e == nil {
			defer dir.Close()
			if err := dir.Remove(key); err != nil && !errors.Is(err, os.ErrNotExist) {
				log.Errorf("assets: failed to remove staged file %s: %v", key, err)
			}
			_ = dir.Remove(v.AssetID) // Only succeeds if this was the last blob.
		}
	}
	// Until this function returns ownership, even a panic in a streaming
	// reader must close and discard the unfinished file.
	transferred := false
	defer func() {
		if !transferred {
			_ = out.Close()
			cleanup()
		}
	}()
	digest := sha256.New()
	original := sha1.New() //nolint:gosec // Checks against an existing index value, never used for authorization.
	limit := assetSizeLimit()
	dst := io.MultiWriter(out, digest)
	if sourceHash != "" {
		dst = io.MultiWriter(dst, original)
	}
	n, err := io.Copy(dst, io.LimitReader(src, limit+1))
	if err == nil {
		err = out.Sync()
	}
	if closeErr := out.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		switch {
		case n == 0:
			err = errAssetInput
		case n > limit:
			err = errAssetLarge
		case sourceHash != "" && hex.EncodeToString(original.Sum(nil)) != sourceHash:
			err = errAssetConflict
		}
	}
	if err != nil {
		return nil, err
	}
	v.FileSize = n
	v.FileHash = hex.EncodeToString(digest.Sum(nil))
	transferred = true
	return cleanup, nil
}

type assetUpload struct {
	collectionID  string
	newCollection string
	importHash    string
	folder        string
	entity.AssetVersion
	fields         assetFields
	expected       int
	replaceCurrent bool
	cleanup        func()
}

func (u *assetUpload) discard() {
	if u.cleanup != nil {
		u.cleanup()
	}
}

// Read one multipart file as a stream, regardless of the field order.
// The untrusted filename is metadata only, never a filesystem path.
func (u *assetUpload) multipart(c *gin.Context, create bool) error {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, assetSizeLimit()+(128<<10))
	reader, err := c.Request.MultipartReader()
	if err != nil {
		return errAssetInput
	}
	fields := make(map[string]string)
	for {
		part, e := reader.NextPart()
		if errors.Is(e, io.EOF) {
			break
		}
		if e != nil {
			var limit *http.MaxBytesError
			if errors.As(e, &limit) {
				return e
			}
			return errAssetInput
		}
		key := part.FormName()
		if key == "file" && part.FileName() != "" && u.cleanup == nil {
			u.FileName = part.FileName()
			u.cleanup, e = saveAssetBlobContext(c.Request.Context(), &u.AssetVersion, part, "")
			if e != nil {
				return e
			}
			continue
		}
		if _, dup := fields[key]; dup || len(fields) >= 15 || part.FileName() != "" {
			return errAssetInput
		}
		data, e := io.ReadAll(io.LimitReader(part, 8193))
		if e != nil || len(data) > 8192 || !utf8.Valid(data) {
			return errAssetInput
		}
		value := string(data)
		fields[key] = value
		switch key {
		case "ChangeNote":
			u.ChangeNote = value
		case "ReplaceCurrent":
			if create || (value != "true" && value != "false") {
				return errAssetInput
			}
			u.replaceCurrent = value == "true"
		case "Version":
			u.expected, e = strconv.Atoi(value)
			if create || e != nil || u.expected <= 0 {
				return errAssetInput
			}
		default:
			if !create {
				return errAssetInput
			}
			switch key {
			case "CollectionID":
				if !rnd.IsUID(value, entity.CollectionUID) || u.newCollection != "" {
					return errAssetInput
				}
				u.collectionID = value
			case "NewCollection":
				if !validImportCollectionName(value) || u.collectionID != "" {
					return errAssetInput
				}
				u.newCollection = value
			case "Folder":
				if !validAssetFolder(value) {
					return errAssetInput
				}
				u.folder = value
			case "ImportSHA256":
				if !validImportSHA256(value) {
					return errAssetInput
				}
				u.importHash = value
			case "Title":
				u.fields.Title = &value
			case "Caption":
				u.fields.Caption = &value
			case "Keywords":
				u.fields.Keywords = &value
			case "BrandID":
				u.fields.BrandID = &value
			case "CampaignID":
				u.fields.CampaignID = &value
			case "License":
				u.fields.License = &value
			case "RightsOwner":
				u.fields.RightsOwner = &value
			case "CreditLine":
				u.fields.CreditLine = &value
			case "StartsAt":
				u.fields.StartsAt = &value
			case "Delivery":
				u.fields.Delivery = &value
			case "ExpiresAt":
				u.fields.ExpiresAt = &value
			default:
				return errAssetInput
			}
		}
	}
	if u.cleanup == nil || (u.collectionID != "" || u.newCollection != "") && u.importHash == "" {
		return errAssetInput
	}
	return nil
}

// Snapshot the visible indexed original. A generated JPEG sidecar may be
// primary, in which case prefer the underlying raw, video or source file.
func (u *assetUpload) photo(c *gin.Context, s *entity.Session, a *entity.Asset) error {
	var request struct {
		PhotoUID string
		assetFields
	}
	if readAssetJSON(c, &request) != nil || !rnd.IsUID(request.PhotoUID, entity.PhotoUID) {
		return errAssetInput
	}
	if !s.Grants(acl.ResourcePhotos, acl.ActionDownload) || s.HasScope() || !get.Config().Settings().DownloadEnabled() || !get.Config().Settings().Download.Originals {
		return errAssetDenied
	}
	uid := request.PhotoUID
	if ok, e := search.PhotoVisibleToSession(uid, s); e != nil || !ok {
		return gorm.ErrRecordNotFound
	}
	var photo entity.Photo
	if err := entity.Db().Where("photo_uid = ?", uid).First(&photo).Error; err != nil {
		return err
	}
	if photo.PhotoPrivate {
		return errAssetDenied
	}
	var file entity.File
	if err := entity.Db().Where("photo_uid = ? AND file_root = ? AND file_missing = ? AND file_sidecar = ?", uid, "/", false, false).Order("file_video DESC, file_primary DESC, id ASC").First(&file).Error; err != nil {
		return err
	}
	if !file.Exportable(s) || file.FileHash == "" || !filepath.IsLocal(file.FileName) {
		return errAssetDenied
	}
	if ok, e := search.FileDownloadable(file.FileHash, s); e != nil || !ok {
		return gorm.ErrRecordNotFound
	}
	src, e := os.OpenInRoot(get.Config().OriginalsPath(), file.FileName)
	if e != nil {
		return gorm.ErrRecordNotFound
	}
	defer src.Close()
	if st, e := src.Stat(); e != nil || !st.Mode().IsRegular() {
		return errAssetInput
	}
	a.PhotoUID = &uid
	a.AssetTitle = photo.PhotoTitle
	a.AssetCaption = photo.PhotoCaption
	u.fields = request.assetFields
	u.FileName = filepath.Base(file.FileName)
	u.cleanup, e = saveAssetBlobContext(c.Request.Context(), &u.AssetVersion, src, file.FileHash)
	return e
}

func currentAssetVersion(a *entity.Asset, v *entity.AssetVersion) {
	a.Version = v.VersionNumber
	a.VersionUID = v.VersionUID
	a.FileName = v.FileName
	a.FileHash = v.FileHash
	a.MimeType = v.MimeType
	a.AssetType = v.AssetType
	a.FileSize = v.FileSize
	a.ApprovalState = entity.ApprovalStateDraft
}

// CreateAsset accepts a new file or links an indexed original.
//
// @Summary Create a draft asset with revision 1
// @Tags Assets
// @Accept mpfd,json
// @Param file formData file false "File or JSON with PhotoUID"
// @Param CollectionID formData string false "Managed collection UID, requires ImportSHA256"
// @Param NewCollection formData string false "Create or reuse a named collection, requires ImportSHA256"
// @Param ImportSHA256 formData string false "Lowercase SHA-256 of the uploaded bytes"
// @Success 200 {object} assetResponse
// @Router /api/v1/assets [post]
func CreateAsset(router *gin.RouterGroup) {
	AssetImports(router)
	AssetVersions(router)
	AssetLinks(router)
	AssetStorage(router)
	router.POST("/assets", func(c *gin.Context) {
		s := assetSession(c, acl.ActionCreate)
		if s == nil {
			return
		}
		if !get.Config().Settings().Features.Upload {
			AbortForbidden(c)
			return
		}
		a := entity.NewAsset(entity.AssetTypeOther)
		a.CreatedBy = s.UserUID
		a.UpdatedBy = s.UserUID
		input := assetUpload{AssetVersion: *entity.NewAssetVersion(a.AssetUID, 1)}
		defer input.discard()
		var err error
		if c.ContentType() == "multipart/form-data" {
			err = input.multipart(c, true)
		} else {
			err = input.photo(c, s, a)
		}
		if err != nil {
			assetError(c, err)
			return
		}
		if input.importHash != "" && input.FileHash != input.importHash {
			assetError(c, errAssetInput)
			return
		}
		var duplicate *entity.Asset
		var collectionUID string
		a.AssetFolder = input.folder
		input.CreatedBy = s.UserUID
		currentAssetVersion(a, &input.AssetVersion)
		if err = input.fields.applyFromSession(a, s); err != nil {
			assetError(c, err)
			return
		}
		err = assetWriteTransaction(entity.Db().WithContext(c.Request.Context()), func(tx *gorm.DB) error {
			if e := validateAssetRelations(tx, a); e != nil {
				return e
			}
			if input.importHash != "" {
				var lookupErr error
				if duplicate, lookupErr = importedAsset(tx, s, a); lookupErr != nil {
					return lookupErr
				}
				if duplicate != nil {
					return errImportDuplicate
				}
			}
			if a.PhotoUID != nil {
				var n int64
				if e := tx.Model(&entity.Asset{}).Where("photo_uid = ?", *a.PhotoUID).Count(&n).Error; e != nil {
					return e
				}
				if n != 0 {
					return errAssetConflict
				}
			}
			if e := tx.Create(a).Error; e != nil {
				return e
			}
			if e := tx.Create(&input.AssetVersion).Error; e != nil {
				return e
			}
			if input.collectionID != "" || input.newCollection != "" {
				var e error
				if collectionUID, e = assignImportCollection(tx, s, a, input.collectionID, input.newCollection); e != nil {
					return e
				}
			}
			action := "uploaded"
			if a.PhotoUID != nil {
				action = "linked"
			}
			return assetEvent(tx, s, a, action, input.ChangeNote)
		})
		if errors.Is(err, errImportDuplicate) && duplicate != nil {
			c.Header("X-Import-Duplicate", "true")
			assetDetails(c, s, duplicate.AssetUID)
			return
		}
		if err != nil {
			assetError(c, err)
			return
		}
		input.cleanup = nil
		if collectionUID != "" {
			c.Header("X-Import-Collection", collectionUID)
		}
		assetDetails(c, s, a.AssetUID)
	})
}

// changeAssetVersion updates the pointer and, only in overwrite mode, forgets
// the previous current version. Requiring a matching mode and version prevents
// a settings change or a stale tab from silently discarding someone else's work.
func changeAssetVersion(s *entity.Session, uid string, expected int, replaceCurrent bool, change func(*gorm.DB, *entity.Asset) error) error {
	var obsolete *entity.AssetVersion
	err := mutateAsset(s, uid, expected, func(tx *gorm.DB, a *entity.Asset) error {
		if !describeAsset(*a, s).CanRestore {
			return errAssetDenied
		}
		if replaceCurrent != get.Config().Settings().Features.DisableAssetVersioning || replaceCurrent && expected <= 0 {
			return errAssetConflict
		}
		oldID := a.VersionUID
		if err := change(tx, a); err != nil {
			return err
		}
		if !replaceCurrent {
			return nil
		}

		var previous entity.AssetVersion
		if err := tx.Where("asset_id = ? AND version_uid = ?", uid, oldID).First(&previous).Error; err != nil {
			return err
		}
		if err := tx.Where("asset_id = ? AND version_id = ?", uid, oldID).Delete(&entity.AssetRendition{}).Error; err != nil {
			return err
		}
		// Forget declarations made by this overwritten revision. References
		// to it from other work must remain so reviewers see a warning.
		if err := tx.Where("version_uid = ?", oldID).Delete(&entity.AssetVersionSource{}).Error; err != nil {
			return err
		}
		if err := tx.Delete(&previous).Error; err != nil {
			return err
		}
		// A restored version shares its immutable bytes with the original.
		var references int64
		if err := tx.Model(&entity.AssetVersion{}).Where("asset_id = ? AND storage_path = ?", uid, previous.StoragePath).Count(&references).Error; err != nil {
			return err
		}
		if references == 0 {
			_, e := assetPath(&previous)
			if e != nil {
				return e
			}
			if isS3Asset(&previous) {
				if _, _, e = remoteAssetStore(&previous); e != nil {
					return e
				}
			}
			obsolete = &previous
		}
		return nil
	})
	// Remove unreferenced bytes only after SQL has successfully committed.
	// A cleanup failure must not roll back or delete the replacement file.
	if err == nil && obsolete != nil {
		e := removeAssetBlob(obsolete)
		if e != nil && !errors.Is(e, os.ErrNotExist) {
			log.Errorf("assets: cannot remove superseded version of %s: %v", uid, e)
		}
	}
	return err
}

// AssetVersions appends revisions by default. If versioning is disabled,
// ReplaceCurrent confirms that the client expects a destructive replacement.
//
// @Summary Append an asset version
// @Tags Assets
// @Param uid path string true "Asset UID"
// @Param file formData file true "Replacement file"
// @Param Version formData int false "Expected current version, required in overwrite mode"
// @Param ReplaceCurrent formData bool false "Must match the server overwrite setting"
// @Success 200 {object} assetResponse
// @Router /api/v1/assets/{uid}/versions [post]
func AssetVersions(router *gin.RouterGroup) {
	router.POST("/assets/:uid/versions", func(c *gin.Context) {
		s := assetSession(c, acl.ActionVersion)
		if s == nil {
			return
		}
		if !get.Config().Settings().Features.Upload {
			AbortForbidden(c)
			return
		}
		uid := c.Param("uid")
		var before entity.Asset
		if err := visibleAssets(entity.Db(), s).Where("asset_uid = ?", uid).First(&before).Error; err != nil {
			assetError(c, err)
			return
		}
		if !describeAsset(before, s).CanRestore {
			AbortForbidden(c)
			return
		}
		input := assetUpload{AssetVersion: *entity.NewAssetVersion(uid, before.Version+1)}
		defer input.discard()
		if err := input.multipart(c, false); err != nil {
			assetError(c, err)
			return
		}
		if (input.expected != 0 || input.replaceCurrent) && input.expected != before.Version {
			assetError(c, errAssetConflict)
			return
		}
		err := changeAssetVersion(s, uid, before.Version, input.replaceCurrent, func(tx *gorm.DB, a *entity.Asset) error {
			if a.FileHash == input.FileHash {
				return errAssetConflict
			}
			if !input.replaceCurrent {
				input.SourceVersionID = a.VersionUID
			}
			input.CreatedBy = s.UserUID
			if err := tx.Create(&input.AssetVersion).Error; err != nil {
				return err
			}
			currentAssetVersion(a, &input.AssetVersion)
			return assetEvent(tx, s, a, "replaced", input.ChangeNote)
		})
		if err != nil {
			assetError(c, err)
			return
		}
		input.cleanup = nil
		assetDetails(c, s, uid)
	})
	router.POST("/assets/:uid/versions/:versionUID/restore", restoreAssetVersion)
}

type assetRestore struct {
	Version        int
	ChangeNote     string
	ReplaceCurrent bool
}

// restoreAssetVersion creates a new revision based on an earlier one.
//
// @Summary Restore a managed asset version
// @Tags Assets
// @Param uid path string true "Asset UID"
// @Param versionUID path string true "Version UID"
// @Param restore body assetRestore false "Expected version and confirmation when overwriting"
// @Success 200 {object} assetResponse
// @Router /api/v1/assets/{uid}/versions/{versionUID}/restore [post]
func restoreAssetVersion(c *gin.Context) {
	s := assetSession(c, acl.ActionVersion)
	if s == nil {
		return
	}
	uid, source := c.Param("uid"), c.Param("versionUID")
	var request assetRestore
	if c.Request.ContentLength != 0 && readAssetJSON(c, &request) != nil {
		assetError(c, errAssetInput)
		return
	}
	err := changeAssetVersion(s, uid, request.Version, request.ReplaceCurrent, func(tx *gorm.DB, a *entity.Asset) error {
		if source == a.VersionUID {
			return errAssetConflict
		}
		var original entity.AssetVersion
		if err := tx.Where("asset_id = ? AND version_uid = ?", uid, source).First(&original).Error; err != nil {
			return err
		}
		file, e := assetBlobContext(c.Request.Context(), &original)
		if e != nil {
			return e
		}
		_ = file.Close()
		v := entity.NewAssetVersion(uid, a.Version+1)
		v.SourceVersionID = source
		v.StoragePath = original.StoragePath
		v.ChangeNote = request.ChangeNote
		v.FileName, v.FileHash, v.FileSize = original.FileName, original.FileHash, original.FileSize
		v.AssetType, v.MimeType = original.AssetType, original.MimeType
		// Restoring the same bytes preserves model attribution. Private prompts
		// and the original review relationship stay on the source revision.
		v.AIGenerated, v.AIModel = original.AIGenerated, original.AIModel
		v.CreatedBy = s.UserUID
		if err := tx.Create(v).Error; err != nil {
			return err
		}
		currentAssetVersion(a, v)
		return assetEvent(tx, s, a, "restored", request.ChangeNote)
	})
	if err != nil {
		assetError(c, err)
		return
	}
	assetDetails(c, s, uid)
}
