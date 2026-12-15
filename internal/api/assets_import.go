package api

import (
	"errors"
	"net/http"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/clean"
	"github.com/photoprism/photoprism/pkg/fs"
)

// Folders are relative display metadata. Never use a folder to address a blob.
func validAssetFolder(name string) bool {
	if name == "" {
		return true
	}
	if len(name) > 1024 || strings.Count(name, "/") >= 32 || fs.HasReservedComponent(name) {
		return false
	}
	for part := range strings.SplitSeq(name, "/") {
		if part == "" || len(part) > 255 || strings.TrimSpace(part) != part ||
			strings.HasPrefix(part, ".") || strings.HasSuffix(part, ".") ||
			strings.EqualFold(part, "__MACOSX") || agentZipDevice.MatchString(part) ||
			!clean.PortableName(part) || strings.ContainsAny(part, "\\:") ||
			strings.ContainsFunc(part, func(r rune) bool { return unicode.Is(unicode.Cf, r) }) {
			return false
		}
	}
	return true
}

var importSHA256 = regexp.MustCompile("^[0-9a-f]{64}$")

func validImportSHA256(hash string) bool { return importSHA256.MatchString(hash) }

func validImportAssignment(id string) bool {
	return len(id) <= 42 && utf8.ValidString(id) && !strings.ContainsRune(id, 0) && id == strings.TrimSpace(id)
}

func canImportAssets(s *entity.Session) bool {
	if s == nil || !s.IsRegistered() || !assetTeamSession(s) ||
		!assetGrant(s, acl.ActionCreate) || !assetGrant(s, acl.ActionView) {
		return false
	}
	provider := s.GetProvider()
	return provider.SupportsPasswordAuthentication() && authn.GrantPassword.Equal(s.GrantType) ||
		provider.IsFederatedLogin() && authn.GrantAuthorizationCode.Equal(s.GrantType)
}

func assetImportSession(c *gin.Context) *entity.Session {
	s := assetSession(c, acl.ActionCreate)
	if s == nil {
		return nil
	}
	conf := get.Config()
	if !canImportAssets(s) || conf.ReadOnly() || !conf.Settings().Features.Upload {
		AbortForbidden(c)
		return nil
	}
	return s
}

// Duplicate checks always use the exact assignment, including empty values.
// The current file is denormalized on the asset. Older versions don't count.
func importCandidates(db *gorm.DB, s *entity.Session, brand, campaign string) *gorm.DB {
	return visibleAssets(db, s).Where("brand_id = ? AND campaign_id = ?", brand, campaign)
}

// importedAsset repeats the advisory preflight using the server-computed digest
// inside the write transaction. Hidden files must never prevent a new upload.
func importedAsset(tx *gorm.DB, s *entity.Session, a *entity.Asset) (*entity.Asset, error) {
	if !canImportAssets(s) {
		return nil, errAssetDenied
	}
	var prior entity.Asset
	err := importCandidates(tx, s, a.BrandID, a.CampaignID).
		Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("file_hash = ? AND file_size = ?", a.FileHash, a.FileSize).
		Order("id ASC").Take(&prior).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &prior, nil
}

// AssetImports registers the interactive import helpers alongside asset creation.
func AssetImports(router *gin.RouterGroup) {
	router.GET("/assets/import/folders", listAssetImportFolders)
	router.GET("/assets/import/collections", listAssetImportCollections)
	router.POST("/assets/import/check", checkAssetImports)
}

// @Summary List visible managed asset folders
// @Tags Assets
// @Param brand_id query string false "Omit for all brands, empty for unassigned"
// @Param campaign_id query string false "Omit for all campaigns, empty for unassigned"
// @Success 200 {array} string
// @Router /api/v1/assets/import/folders [get]
func listAssetImportFolders(c *gin.Context) {
	s := assetImportSession(c)
	if s == nil {
		return
	}
	q := visibleAssets(entity.Db().WithContext(c.Request.Context()), s)
	for _, key := range []string{"brand_id", "campaign_id"} {
		if values, ok := c.GetQueryArray(key); ok {
			if len(values) != 1 || !validImportAssignment(values[0]) {
				assetError(c, errAssetInput)
				return
			}
			q = q.Where(key+" = ?", values[0])
		}
	}
	folders := []string{}
	err := q.Where("asset_folder <> ?", "").Distinct("asset_folder").
		Order("asset_folder ASC").Limit(5000).Pluck("asset_folder", &folders).Error
	if err != nil {
		assetError(c, err)
		return
	}
	c.JSON(http.StatusOK, folders)
}

type assetImportCheck struct {
	BrandID    string
	CampaignID string
	Hashes     []string
}

// @Summary Check visible current files before a managed import
// @Tags Assets
// @Accept json
// @Param request body assetImportCheck true "Exact assignment and up to 250 lowercase SHA-256 hashes"
// @Success 200 {array} string
// @Router /api/v1/assets/import/check [post]
func checkAssetImports(c *gin.Context) {
	s := assetImportSession(c)
	if s == nil {
		return
	}
	var in assetImportCheck
	if readAssetJSON(c, &in) != nil || !validImportAssignment(in.BrandID) || !validImportAssignment(in.CampaignID) ||
		len(in.Hashes) == 0 || len(in.Hashes) > 250 {
		assetError(c, errAssetInput)
		return
	}
	for _, hash := range in.Hashes {
		if !validImportSHA256(hash) {
			assetError(c, errAssetInput)
			return
		}
	}
	matches := []string{}
	db := entity.Db().WithContext(c.Request.Context())
	err := importCandidates(db, s, in.BrandID, in.CampaignID).
		Where("file_hash IN ?", in.Hashes).Distinct("file_hash").
		Order("file_hash ASC").Pluck("file_hash", &matches).Error
	if err != nil {
		assetError(c, err)
		return
	}
	c.JSON(http.StatusOK, matches)
}
