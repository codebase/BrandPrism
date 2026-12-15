package api

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/txt"
)

type assetImportCollection struct {
	UID     string `gorm:"column:collection_uid"`
	Name    string `gorm:"column:collection_name"`
	BrandID string `gorm:"column:brand_id"`
}

func validImportCollectionName(name string) bool {
	return name != "" && name != "." && name != ".." && len(name) <= 128 && utf8.ValidString(name) &&
		strings.TrimSpace(name) == name && !strings.ContainsAny(name, "/\\") &&
		!strings.ContainsFunc(name, func(r rune) bool { return unicode.IsControl(r) || unicode.Is(unicode.Cf, r) })
}

// Managed imports can add files to the owner's collections or, for managers,
// the team's collections. No general access to collection metadata is granted.
func importCollections(db *gorm.DB, s *entity.Session) *gorm.DB {
	q := db.Model(&entity.Collection{})
	if !assetManager(s) {
		q = q.Where("collections.created_by = ?", s.UserUID)
	}
	return q
}

// Only expose destinations with a visible member still assigned to their brand.
func visibleImportCollections(db *gorm.DB, s *entity.Session) *gorm.DB {
	members := visibleAssets(db, s).Select("1").
		Joins("JOIN asset_collections ac ON ac.asset_id = assets.id").
		Where("ac.collection_id = collections.id AND assets.brand_id = collections.brand_id")
	return importCollections(db, s).Where("EXISTS (?)", members)
}

// @Summary List managed collections available for import
// @Tags Assets
// @Param brand_id query string false "Omit for all brands, empty for unassigned"
// @Param count query int false "Maximum results (1-1000)" default(100)
// @Param offset query int false "Result offset" default(0)
// @Success 200 {array} assetImportCollection
// @Router /api/v1/assets/import/collections [get]
func listAssetImportCollections(c *gin.Context) {
	s := assetImportSession(c)
	if s == nil {
		return
	}
	count, e1 := strconv.Atoi(c.DefaultQuery("count", "100"))
	offset, e2 := strconv.Atoi(c.DefaultQuery("offset", "0"))
	if e1 != nil || e2 != nil || count < 1 || count > 1000 || offset < 0 {
		assetError(c, errAssetInput)
		return
	}
	q := visibleImportCollections(entity.Db().WithContext(c.Request.Context()), s)
	if values, ok := c.GetQueryArray("brand_id"); ok {
		if len(values) != 1 || !validImportAssignment(values[0]) {
			assetError(c, errAssetInput)
			return
		}
		q = q.Where("collections.brand_id = ?", values[0])
	}
	result := []assetImportCollection{}
	err := q.Select("collection_uid, collection_name, brand_id").
		Order("collection_name ASC, id ASC").Limit(count).Offset(offset).Find(&result).Error
	if err != nil {
		assetError(c, err)
		return
	}
	c.JSON(http.StatusOK, result)
}

// assignImportCollection runs after byte verification and duplicate detection,
// in the same transaction as the new asset, its version and its audit event.
func assignImportCollection(tx *gorm.DB, s *entity.Session, a *entity.Asset, uid, name string) (string, error) {
	var collection entity.Collection
	q := importCollections(tx, s)
	if uid != "" {
		q = visibleImportCollections(tx, s).Where("collection_uid = ?", uid)
	} else {
		q = q.Where("collection_name = ?", name)
	}
	err := q.Where("collections.brand_id = ?", a.BrandID).Clauses(clause.Locking{Strength: "UPDATE"}).
		Order("collections.id ASC").Take(&collection).Error
	if errors.Is(err, gorm.ErrRecordNotFound) && uid == "" {
		collection = *entity.NewCollection(name, txt.SlugUnique(name))
		collection.BrandID, collection.CreatedBy, collection.UpdatedBy = a.BrandID, s.UserUID, s.UserUID
		err = tx.Create(&collection).Error
	}
	if err != nil {
		return "", err
	}
	member := entity.AssetCollection{AssetID: a.ID, CollectionID: collection.ID}
	if err = tx.Create(&member).Error; err != nil {
		return "", err
	}
	err = tx.Model(&collection).Updates(map[string]any{
		"updated_by": s.UserUID, "asset_count": gorm.Expr("asset_count + 1"),
	}).Error
	return collection.CollectionUID, err
}
