package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mattn/go-sqlite3"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/pkg/clean"
	"github.com/photoprism/photoprism/pkg/dsn"
	"github.com/photoprism/photoprism/pkg/i18n"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// Managed assets live in one authenticated team's library. Approval makes
// a revision available to that team only, never to the public kit endpoints.
func assetSession(c *gin.Context, permission acl.Permission) *entity.Session {
	c.Header("Cache-Control", "private, no-store")
	s := Auth(c, acl.ResourceAssets, permission)
	if s.Abort(c) {
		return nil
	}
	conf := get.Config()
	if conf.Public() || conf.Portal() || !s.IsRegistered() || !assetGrant(s, permission) || (c.Request.Method != http.MethodGet && conf.ReadOnly()) {
		AbortForbidden(c)
		return nil
	}
	return s
}

func assetGrant(s *entity.Session, p acl.Permission) bool {
	return s.Grants(acl.ResourceAssets, p) && (s.NoScope() || s.ValidateScope(acl.ResourceAssets, acl.Permissions{p}))
}

func assetDate() string { return time.Now().UTC().Format(time.DateOnly) }

func assetManager(s *entity.Session) bool { return s.Grants(acl.ResourceAssets, acl.AccessAll) }

// Scoped applications and app passwords do not inherit a user's team-only access.
func assetTeamSession(s *entity.Session) bool {
	return s.NoScope() && s.NoClient() && !s.IsApplication() && !s.IsOAuthApp() && !s.IsClient()
}

// Apply the same row-level boundary to search, detail, version and download.
func visibleAssets(db *gorm.DB, s *entity.Session) *gorm.DB {
	q := db.Model(&entity.Asset{}).Where("version > 0")
	day := assetDate()
	if !assetTeamSession(s) {
		q = q.Scopes(entity.AssetAgentDeliverySQL("", false), entity.AssetRightsActiveSQL("", day))
	}
	if assetManager(s) {
		return q
	}
	states := []entity.ApprovalState{entity.ApprovalStateApproved}
	if assetGrant(s, acl.ActionApprove) {
		states = append(states, entity.ApprovalStateReview)
	}
	// Apply the date predicate before grouping the owner's exception.
	visible := entity.AssetRightsActiveSQL("", day)(db.Where("approval_state IN ?", states))
	if s.Grants(acl.ResourceAssets, acl.AccessOwn) {
		visible = visible.Or("created_by = ?", s.UserUID)
	}
	return q.Where(visible)
}

type assetResponse struct {
	entity.Asset
	CanEdit            bool
	CanDownload        bool
	CanDownloadHistory bool
	ReferencesChanged  bool `json:"ReferencesChanged,omitempty"`
	CanCompare         bool `json:"CanCompare,omitempty"`
	CanApprove         bool
	CanDelete          bool
	CanRestore         bool
	CanShare           bool
	ReviewAgent        string           `json:"ReviewAgent,omitempty"`
	Submission         *assetSubmission `json:"Submission,omitempty"`
}

func describeAsset(a entity.Asset, s *entity.Session) assetResponse {
	conf := get.Config()
	write := !conf.ReadOnly()
	manager := assetManager(s)
	active := a.RightsActive(assetDate())
	own := a.CreatedBy == s.UserUID && s.Grants(acl.ResourceAssets, acl.AccessOwn)
	edit := write && featureEdit.Enabled() && assetGrant(s, acl.ActionUpdate) && (manager || own && a.ApprovalState != entity.ApprovalStateApproved)
	approve := write && featureEdit.Enabled() && assetGrant(s, acl.ActionApprove) && (a.ApprovalState == entity.ApprovalStateReview || manager && a.ApprovalState == entity.ApprovalStateDraft) && active
	download := conf.Settings().DownloadEnabled() && conf.Settings().Download.Originals && assetGrant(s, acl.ActionDownload)
	return assetResponse{
		Asset: a, CanEdit: edit, CanDownload: active && download, CanApprove: approve,
		CanDelete:          write && manager && featureArchive.Enabled() && assetGrant(s, acl.ActionDelete),
		CanRestore:         edit && assetGrant(s, acl.ActionVersion),
		CanShare:           a.ApprovalState == entity.ApprovalStateApproved && active && a.Delivery == "" && write && manager && download && featureShare.Enabled() && assetGrant(s, acl.ActionShare),
		CanDownloadHistory: manager && download && active,
	}
}

func assetHistoryAllowed(s *entity.Session, a *entity.Asset) bool {
	return assetManager(s) || s.Grants(acl.ResourceAssets, acl.AccessOwn) && a.CreatedBy == s.UserUID
}

func assetDetails(c *gin.Context, s *entity.Session, uid string) {
	var a entity.Asset
	db := entity.Db()
	if err := visibleAssets(db, s).Where("asset_uid = ?", uid).First(&a).Error; err != nil {
		assetError(c, err)
		return
	}
	if assetHistoryAllowed(s, &a) {
		// The model is useful provenance. The original prompt may include a private brief.
		if err := db.Omit("AIPrompt").Where("asset_id = ?", uid).Order("version_number DESC").Find(&a.Versions).Error; err != nil {
			assetError(c, err)
			return
		}
		if err := db.Where("asset_id = ?", uid).Order("id DESC").Limit(100).Find(&a.History).Error; err != nil {
			assetError(c, err)
			return
		}
	}
	for i := range a.History {
		a.History[i].SharedWithAgent = a.History[i].FeedbackGrantUID != ""
	}
	details := []assetResponse{describeAsset(a, s)}
	if err := markReviewOptions(db.WithContext(c.Request.Context()), s, details); err != nil {
		assetError(c, err)
		return
	}
	item := details[0]
	if err := describeSubmissions(db.WithContext(c.Request.Context()), s, &item); err != nil {
		assetError(c, err)
		return
	}
	if item.CanApprove {
		to, err := agentReviewRecipient(db, s, &a)
		if err != nil {
			assetError(c, err)
			return
		}
		item.ReviewAgent = to.ClientName
	}
	c.JSON(http.StatusOK, item)
}

// GetAsset returns one visible asset, with history for its managers.
//
// @Summary Get a managed asset
// @Tags Assets
// @Param uid path string true "Asset UID"
// @Success 200 {object} assetResponse
// @Router /api/v1/assets/{uid} [get]
func GetAsset(router *gin.RouterGroup) {
	router.GET("/assets/:uid", func(c *gin.Context) {
		if s := assetSession(c, acl.ActionView); s != nil {
			assetDetails(c, s, c.Param("uid"))
		}
	})
}

// SearchAssets searches managed assets, including files that have no photo.
//
// @Summary Search managed assets
// @Tags Assets
// @Param q query string false "Title, filename, caption, brand, campaign or keywords"
// @Param brand_id query string false "Brand"
// @Param campaign_id query string false "Campaign"
// @Param collection_id query string false "Managed collection UID"
// @Param approval_state query string false "Approval status"
// @Param photo_uid query string false "Linked photo"
// @Param type query string false "File type"
// @Param kit_logo query bool false "Only current, eligible marks for the specified brand_id"
// @Param options_for query string false "Compare visible options for this file, requires options_version and no other filters"
// @Param options_version query string false "Current revision UID of the file being compared"
// @Param count query int false "Maximum results (1-1000)" default(100)
// @Param offset query int false "Offset (>=0)" default(0)
// @Param cursor query string false "Continue a filtered page using X-Next-Cursor, without an offset"
// @Success 200 {array} assetResponse
// @Header 200 {string} X-Next-Cursor "Empty after the last page"
// @Router /api/v1/assets [get]
func SearchAssets(router *gin.RouterGroup) {
	router.GET("/assets", func(c *gin.Context) {
		s := assetSession(c, acl.ActionSearch)
		if s == nil {
			return
		}
		count, e1 := strconv.Atoi(c.DefaultQuery("count", "100"))
		offset, e2 := strconv.Atoi(c.DefaultQuery("offset", "0"))
		if e1 != nil || e2 != nil || count < 1 || count > 1000 || offset < 0 || len(c.Query("q")) > 512 {
			assetError(c, errAssetInput)
			return
		}
		_, anchor := c.GetQuery("options_for")
		_, version := c.GetQuery("options_version")
		cursor, paged := c.GetQuery("cursor")
		if paged && (anchor || version || offset != 0 || len(c.Request.URL.Query()["cursor"]) != 1) {
			assetError(c, errAssetInput)
			return
		}
		if anchor || version {
			searchReviewOptions(c, s, count, offset)
			return
		}
		db := entity.Db().WithContext(c.Request.Context())
		q := visibleAssets(db, s)
		if values, ok := c.GetQueryArray("collection_id"); ok {
			if !canImportAssets(s) {
				assetError(c, errAssetDenied)
				return
			}
			if len(values) != 1 || !rnd.IsUID(values[0], entity.CollectionUID) {
				assetError(c, errAssetInput)
				return
			}
			membership := importCollections(db, s).Select("1").
				Joins("JOIN asset_collections ac ON ac.collection_id = collections.id").
				Where("ac.asset_id = assets.id AND collections.brand_id = assets.brand_id AND collections.collection_uid = ?", values[0])
			q = q.Where("EXISTS (?)", membership)
		}
		if paged {
			pos, err := readAssetCursor(cursor, c.Request.URL.Query())
			if err != nil {
				assetError(c, err)
				return
			}
			q = q.Where("(assets.updated_at, assets.id) < (?, ?)", pos.At, pos.ID)
		}
		if folder := c.Query("folder"); folder != "" {
			if !validAssetFolder(folder) {
				assetError(c, errAssetInput)
				return
			}
			q = q.Where("(asset_folder = ? OR "+clean.SqlLikeCond(entity.DbDialect(), false, "asset_folder")+")", folder, clean.SqlLike(folder)+"/%")
		}
		if logo, ok := c.GetQuery("kit_logo"); ok {
			if (logo != "true" && logo != "false") || (logo == "true" && !rnd.IsUID(c.Query("brand_id"), entity.BrandUID)) {
				assetError(c, errAssetInput)
				return
			}
			if logo == "true" {
				q = kitLogos(q)
			}
		}
		for key, column := range map[string]string{"brand_id": "brand_id", "campaign_id": "campaign_id", "type": "asset_type", "approval_state": "approval_state", "photo_uid": "photo_uid"} {
			if value := c.Query(key); value != "" {
				q = q.Where(column+" = ?", value)
			}
		}
		terms := strings.Fields(c.Query("q"))
		if len(terms) > 24 {
			assetError(c, errAssetInput)
			return
		}
		if len(terms) > 0 {
			q = entity.FilterAssetTerms(db, q, terms)
			text := clean.SqlLikeAny(entity.DbDialect(), false, "asset_title", "asset_caption", "keywords", "file_name", "asset_folder")
			ids := clean.SqlLikeAny(entity.DbDialect(), true, "brand_id", "campaign_id")
			for _, term := range terms {
				pattern := "%" + clean.SqlLike(term) + "%"
				q = q.Where("("+text+" OR "+ids+")", pattern, pattern, pattern, pattern, pattern, pattern, pattern)
			}
		}
		var assets []entity.Asset
		if err := q.Limit(count + 1).Offset(offset).Order("updated_at DESC, id DESC").Find(&assets).Error; err != nil {
			assetError(c, err)
			return
		}
		next := ""
		if len(assets) > count {
			assets = assets[:count]
			next = assetCursor(assets[count-1], c.Request.URL.Query())
		}
		c.Header("X-Next-Cursor", next)
		result := make([]assetResponse, len(assets))
		for i, a := range assets {
			result[i] = describeAsset(a, s)
		}
		if err := markChangedSubmissions(db, s, result); err != nil {
			assetError(c, err)
			return
		}
		if err := markReviewOptions(db, s, result); err != nil {
			assetError(c, err)
			return
		}
		c.JSON(http.StatusOK, result)
	})
}

var (
	errAssetInput    = errors.New("invalid asset")
	errAssetDenied   = errors.New("asset action denied")
	errAssetConflict = errors.New("asset changed")
	errAssetLarge    = errors.New("asset too large")
)

func assetError(c *gin.Context, err error) {
	var limit *http.MaxBytesError
	var sqliteErr sqlite3.Error
	switch {
	case errors.Is(err, context.DeadlineExceeded), errors.Is(err, errAssetBackend):
		c.Header("Retry-After", "2")
		Abort(c, http.StatusServiceUnavailable, i18n.ErrBusy)
	case errors.Is(err, gorm.ErrRecordNotFound):
		AbortEntityNotFound(c)
	case errors.Is(err, errAssetDenied):
		AbortForbidden(c)
	case errors.Is(err, syscall.ENOSPC), errors.Is(err, syscall.EDQUOT),
		errors.As(err, &sqliteErr) && sqliteErr.Code == sqlite3.ErrFull:
		// A full filesystem or database needs operator attention. Never send
		// the underlying path or suggest that buying storage will fix it.
		resp := i18n.NewResponse(http.StatusInsufficientStorage, i18n.ErrInsufficientStorage)
		resp.Details = "storage_full"
		c.AbortWithStatusJSON(resp.Code, resp)
	case errors.Is(err, errAssetConflict), errors.Is(err, gorm.ErrDuplicatedKey):
		Abort(c, http.StatusConflict, i18n.ErrBusy)
	case errors.Is(err, errAssetLarge), errors.As(err, &limit):
		Abort(c, http.StatusRequestEntityTooLarge, i18n.ErrBadRequest)
	case errors.Is(err, errAssetInput):
		Abort(c, http.StatusBadRequest, i18n.ErrBadRequest)
	default:
		log.Errorf("assets: %v", err)
		Abort(c, http.StatusInternalServerError, i18n.ErrUnexpected)
	}
}

// Explicit input types prohibit assigning paths, owner IDs or nested associations.
type assetFields struct {
	Title       *string
	Caption     *string
	Keywords    *string
	BrandID     *string
	CampaignID  *string
	License     *string
	RightsOwner *string
	CreditLine  *string
	StartsAt    *string
	Delivery    *string
	ExpiresAt   *string
}
type assetEdit struct {
	assetFields
	ApprovalState    entity.ApprovalState
	ChangeNote       string
	Version          int
	ShareWithAgent   bool
	ReviewVersionUID string
}

func readAssetJSON(c *gin.Context, dst any) error {
	dec := json.NewDecoder(http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil || dec.Decode(new(any)) != io.EOF {
		return errAssetInput
	}
	return nil
}

func (m assetFields) includesRights() bool {
	return m.License != nil || m.RightsOwner != nil || m.CreditLine != nil || m.StartsAt != nil || m.ExpiresAt != nil || m.Delivery != nil
}

func (m assetFields) applyFromSession(a *entity.Asset, s *entity.Session) error {
	if m.includesRights() && (!assetManager(s) || !assetTeamSession(s)) {
		return errAssetDenied
	}
	return m.apply(a)
}

func (m assetFields) apply(a *entity.Asset) error {
	for _, field := range []struct {
		dst    *string
		src    *string
		maxLen int
	}{
		{&a.AssetTitle, m.Title, 255}, {&a.AssetCaption, m.Caption, 8192}, {&a.Keywords, m.Keywords, 4096},
		{&a.BrandID, m.BrandID, 42}, {&a.CampaignID, m.CampaignID, 42}, {&a.License, m.License, 4096}, {&a.ExpiresAt, m.ExpiresAt, 10},
		{&a.RightsOwner, m.RightsOwner, 255}, {&a.CreditLine, m.CreditLine, 512},
		{&a.StartsAt, m.StartsAt, 10}, {&a.Delivery, m.Delivery, 16},
	} {
		if field.src == nil {
			continue
		}
		val := strings.TrimSpace(*field.src)
		if len(val) > field.maxLen || strings.ContainsRune(val, 0) {
			return errAssetInput
		}
		*field.dst = val
	}
	if !a.ValidRightsWindow() {
		return errAssetInput
	}
	switch a.Delivery {
	case "", entity.AssetDeliveryNoLinks, entity.AssetDeliveryTeamOnly:
	default:
		return errAssetInput
	}
	if a.AssetTitle == "" {
		a.AssetTitle = a.FileName
	}
	return nil
}

func assetEvent(tx *gorm.DB, s *entity.Session, a *entity.Asset, action, note string) error {
	return recordAssetEvent(tx, s, a, action, note, "")
}

func recordAssetEvent(tx *gorm.DB, s *entity.Session, a *entity.Asset, action, note, feedbackGrant string) error {
	if len(note) > 4096 || strings.ContainsRune(note, 0) {
		return errAssetInput
	}
	return tx.Create(&entity.AssetEvent{AssetID: a.AssetUID, CreatedBy: s.UserUID, Version: a.Version, Action: action, Note: strings.TrimSpace(note), FeedbackGrantUID: feedbackGrant}).Error
}

// assetWriteTransaction reserves SQLite's writer before validation reads.
// A deferred read-to-write upgrade can fail immediately with SQLITE_BUSY,
// even with a busy timeout. This zero-row statement takes the write lock
// without changing any row, firing triggers, or forcing read transactions
// elsewhere to use BEGIN IMMEDIATE. Stage all blob I/O before calling it.
func assetWriteTransaction(db *gorm.DB, write func(*gorm.DB) error) error {
	return db.Transaction(func(tx *gorm.DB) error {
		if tx.Dialector.Name() == dsn.DialectSQLite {
			if err := tx.Exec("UPDATE assets SET id = id WHERE 0").Error; err != nil {
				return err
			}
		}
		return write(tx)
	})
}

// Keep metadata, the current revision pointer and its activity event atomic.
func mutateAsset(s *entity.Session, uid string, version int, fn func(*gorm.DB, *entity.Asset) error) error {
	return entity.Db().Transaction(func(tx *gorm.DB) error {
		var a entity.Asset
		if err := visibleAssets(tx, s).Clauses(clause.Locking{Strength: "UPDATE"}).Where("asset_uid = ?", uid).First(&a).Error; err != nil {
			return err
		}
		if version != 0 && version != a.Version {
			return errAssetConflict
		}
		a.UpdatedBy = s.UserUID
		if err := fn(tx, &a); err != nil {
			return err
		}
		if a.ApprovalState != entity.ApprovalStateApproved {
			if err := revokeAssetLinks(tx, a.AssetUID); err != nil {
				return err
			}
		}
		return tx.Omit(clause.Associations).Save(&a).Error
	})
}

// applyAssetEdit enforces the same grants, review rules and audit trail for single and batch changes.
func applyAssetEdit(s *entity.Session, uid string, edit assetEdit, permission acl.Permission) error {
	return mutateAsset(s, uid, edit.Version, func(tx *gorm.DB, a *entity.Asset) error {
		rights := describeAsset(*a, s)
		if edit.assetFields != (assetFields{}) {
			if !rights.CanEdit {
				return errAssetDenied
			}
			if err := edit.applyFromSession(a, s); err != nil {
				return err
			}
			if err := validateAssetRelations(tx, a); err != nil {
				return err
			}
		}
		action := "updated"
		if permission != acl.ActionUpdate {
			if edit.Version <= 0 {
				return errAssetConflict
			}
			if !rights.CanApprove || !a.RightsActive(assetDate()) {
				return errAssetDenied
			}
		} else if !rights.CanEdit {
			return errAssetDenied
		}
		recipient, err := feedbackRecipient(tx, s, a, edit)
		if err != nil {
			return err
		}
		if edit.ApprovalState != "" {
			a.ApprovalState = edit.ApprovalState
			action = string(edit.ApprovalState)
		} else if edit.assetFields != (assetFields{}) && a.ApprovalState != entity.ApprovalStateDraft {
			a.ApprovalState = entity.ApprovalStateDraft
		}
		return recordAssetEvent(tx, s, a, action, edit.ChangeNote, recipient)
	})
}

// UpdateAsset updates metadata or signs off on one exact revision.
//
// @Summary Update a managed asset
// @Tags Assets
// @Param uid path string true "Asset UID"
// @Param asset body assetEdit true "Metadata or review decision"
// @Success 200 {object} assetResponse
// @Router /api/v1/assets/{uid} [put]
func UpdateAsset(router *gin.RouterGroup) {
	router.PUT("/assets/:uid", func(c *gin.Context) {
		s := assetSession(c, acl.ActionView)
		if s == nil || featureEdit.Disabled(c, s) {
			return
		}
		var edit assetEdit
		if readAssetJSON(c, &edit) != nil {
			assetError(c, errAssetInput)
			return
		}
		permission := acl.ActionUpdate
		switch edit.ApprovalState {
		case entity.ApprovalStateApproved:
			permission = acl.ActionApprove
		case entity.ApprovalStateRejected:
			permission = acl.ActionReject
		case "", entity.ApprovalStateDraft, entity.ApprovalStateReview:
		default:
			assetError(c, errAssetInput)
			return
		}
		if !assetGrant(s, permission) {
			AbortForbidden(c)
			return
		}
		uid := c.Param("uid")
		err := applyAssetEdit(s, uid, edit, permission)
		if err != nil {
			assetError(c, err)
			return
		}
		if edit.ApprovalState == entity.ApprovalStateRejected && !assetManager(s) {
			c.Status(http.StatusNoContent)
			return
		}
		assetDetails(c, s, uid)
	})
}

// DeleteAsset removes the record from the library, preserving audit data.
//
// @Summary Archive an asset
// @Tags Assets
// @Param uid path string true "Asset UID"
// @Success 204
// @Router /api/v1/assets/{uid} [delete]
func DeleteAsset(router *gin.RouterGroup) {
	router.DELETE("/assets/:uid", func(c *gin.Context) {
		s := assetSession(c, acl.ActionDelete)
		if s == nil {
			return
		}
		uid := c.Param("uid")
		if !rnd.IsUID(uid, entity.AssetUID) {
			AbortEntityNotFound(c)
			return
		}
		err := entity.Db().Transaction(func(tx *gorm.DB) error {
			var a entity.Asset
			if err := visibleAssets(tx, s).Clauses(clause.Locking{Strength: "UPDATE"}).Where("asset_uid = ?", uid).First(&a).Error; err != nil {
				return err
			}
			if !describeAsset(a, s).CanDelete {
				return errAssetDenied
			}
			if err := assetEvent(tx, s, &a, "archived", ""); err != nil {
				return err
			}
			if err := revokeAssetLinks(tx, a.AssetUID); err != nil {
				return err
			}
			if err := tx.Model(&a).Update("photo_uid", nil).Error; err != nil {
				return err
			}
			return tx.Delete(&a).Error
		})
		if err != nil {
			assetError(c, err)
			return
		}
		c.Status(http.StatusNoContent)
	})
}
