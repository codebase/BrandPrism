package api

import (
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/cases"
	"golang.org/x/text/unicode/norm"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// kitLabel normalizes display text while rejecting hidden direction changes,
// control characters and ambiguous names in a single list.
func kitLabel(raw string, seen map[string]bool) (string, error) {
	label := norm.NFC.String(strings.TrimSpace(raw))
	if label == "" || utf8.RuneCountInString(label) > 48 || strings.IndexFunc(label, func(r rune) bool {
		return unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r) || r == '\u2028' || r == '\u2029'
	}) >= 0 {
		return "", errAssetInput
	}
	key := cases.Fold().String(label)
	if seen[key] {
		return "", errAssetInput
	}
	seen[key] = true
	return label, nil
}

// variantLogos checks the live version as well as the managed record. A
// missing, deleted, expired or replaced revision must never supply a mark.
func variantLogos(db *gorm.DB) *gorm.DB {
	return kitLogos(db).Where("EXISTS (SELECT 1 FROM asset_versions AS av WHERE av.asset_id = assets.asset_uid AND av.version_uid = assets.version_uid AND av.version_number = assets.version)")
}

// attachKitVariants retains the editor's order and never discloses a name
// or UID for an ineligible variant. Bound query size even on large kit pages.
func attachKitVariants(db *gorm.DB, brands []entity.Brand, out []savedBrand) error {
	var ids []string
	for _, b := range brands {
		for _, v := range b.LogoVariants {
			ids = append(ids, v.AssetID)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	owners := make(map[string]string, len(ids))
	for chunk := range slices.Chunk(ids, 500) {
		var rows []entity.Asset
		if err := variantLogos(db).Select("asset_uid, brand_id").Where("asset_uid IN ?", chunk).Find(&rows).Error; err != nil {
			return err
		}
		for _, a := range rows {
			owners[a.AssetUID] = a.BrandID
		}
	}
	for i, b := range brands {
		for _, v := range b.LogoVariants {
			if owner, ok := owners[v.AssetID]; ok && owner == b.BrandUID {
				out[i].LogoVariants = append(out[i].LogoVariants, v)
			}
		}
	}
	return nil
}

// applyIdentity replaces only the lists the editor explicitly sent. Legacy
// edits and text-only updates leave hidden or pending logo references intact.
func (fields brandChanges) applyIdentity(tx *gorm.DB, b *entity.Brand) error {
	if fields.Palette != nil {
		if len(*fields.Palette) > entity.MaxBrandColors {
			return errAssetInput
		}
		names := make(map[string]bool)
		b.Palette = make([]entity.BrandColor, 0, len(*fields.Palette))
		for _, entry := range *fields.Palette {
			name, err := kitLabel(entry.Name, names)
			hex := strings.TrimSpace(entry.Hex)
			if err != nil || !kitColor.MatchString(hex) {
				return errAssetInput
			}
			b.Palette = append(b.Palette, entity.BrandColor{Name: name, Hex: strings.ToUpper(hex)})
		}
	}
	if fields.LogoVariants == nil {
		if fields.LogoAssetID != nil && b.LogoAssetID != "" {
			for _, v := range b.LogoVariants {
				if v.AssetID == b.LogoAssetID {
					return errAssetInput
				}
			}
		}
		return nil
	}
	if len(*fields.LogoVariants) > entity.MaxBrandLogos {
		return errAssetInput
	}
	names := make(map[string]bool)
	ids := make([]string, 0, len(*fields.LogoVariants))
	b.LogoVariants = make([]entity.BrandLogo, 0, len(*fields.LogoVariants))
	for _, v := range *fields.LogoVariants {
		name, err := kitLabel(v.Name, names)
		if err != nil || !rnd.IsUID(v.AssetID, entity.AssetUID) || v.AssetID == b.LogoAssetID || slices.Contains(ids, v.AssetID) {
			return errAssetInput
		}
		ids = append(ids, v.AssetID)
		b.LogoVariants = append(b.LogoVariants, entity.BrandLogo{Name: name, AssetID: v.AssetID})
	}
	if len(ids) > 0 {
		var rows []entity.Asset
		if err := variantLogos(tx).Select("asset_uid").Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("brand_id = ? AND asset_uid IN ?", b.BrandUID, ids).Order("asset_uid").Find(&rows).Error; err != nil {
			return err
		}
		if len(rows) != len(ids) {
			return errAssetInput
		}
	}
	return nil
}
