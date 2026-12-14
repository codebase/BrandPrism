package entity

import (
	"time"

	"gorm.io/gorm"

	"github.com/photoprism/photoprism/pkg/rnd"
)

const (
	BrandUID       = byte('b')
	MaxBrandColors = 24
	MaxBrandLogos  = 12
)

// BrandColor is an ordered swatch in addition to the two base colors.
type BrandColor struct {
	Name string `json:"Name"`
	Hex  string `json:"Hex"`
}

// BrandLogo names a managed alternative to the official mark. Its eligibility
// depends on the current revision and is checked whenever the kit is read.
type BrandLogo struct {
	Name    string `json:"Name"`
	AssetID string `json:"AssetID"`
}

// Brand is a saved identity in the installation's shared asset library.
type Brand struct {
	ID               uint   `gorm:"primaryKey" yaml:"-"`
	BrandUID         string `gorm:"type:bytes;size:42;uniqueIndex;" json:"UID" yaml:"UID"`
	BrandName        string `gorm:"type:VARCHAR(255);index;" json:"Name" yaml:"Name"`
	BrandSlug        string `gorm:"type:VARCHAR(255);uniqueIndex;" json:"Slug" yaml:"Slug"`
	BrandDescription string `gorm:"type:TEXT;" json:"Description,omitempty" yaml:"Description,omitempty"`

	// Styling
	PrimaryColor   string `gorm:"type:VARCHAR(20);" json:"PrimaryColor,omitempty" yaml:"PrimaryColor,omitempty"`
	SecondaryColor string `gorm:"type:VARCHAR(20);" json:"SecondaryColor,omitempty" yaml:"SecondaryColor,omitempty"`
	LogoAssetID    string `gorm:"type:bytes;size:42;" json:"LogoAssetID,omitempty" yaml:"LogoAssetID,omitempty"`
	// Only the private kit and its scoped MCP response may expose these lists.
	Palette      []BrandColor `gorm:"type:TEXT;serializer:json" json:"-" yaml:"-"`
	LogoVariants []BrandLogo  `gorm:"type:TEXT;serializer:json" json:"-" yaml:"-"`
	Typography   string       `gorm:"type:TEXT;" json:"Typography,omitempty" yaml:"Typography,omitempty"`
	Guidelines   string       `gorm:"type:TEXT;" json:"Guidelines,omitempty" yaml:"Guidelines,omitempty"`
	// Creating or editing a private kit never publishes it to anonymous visitors.
	PublicKit bool `gorm:"default:false" json:"-" yaml:"-"`
	Revision  uint `gorm:"default:1" json:"-" yaml:"-"`

	// Watermarking
	DefaultWatermarkID string `gorm:"type:bytes;size:42;" json:"DefaultWatermarkID,omitempty" yaml:"DefaultWatermarkID,omitempty"`

	// Audit
	CreatedBy string    `gorm:"type:bytes;size:42;index" json:"CreatedBy,omitempty" yaml:"CreatedBy,omitempty"`
	UpdatedBy string    `gorm:"type:bytes;size:42;index" json:"UpdatedBy,omitempty" yaml:"UpdatedBy,omitempty"`
	CreatedAt time.Time `json:"CreatedAt" yaml:"CreatedAt"`
	UpdatedAt time.Time `json:"UpdatedAt" yaml:"UpdatedAt"`
	DeletedAt DeletedAt `gorm:"index" json:"DeletedAt,omitempty" yaml:"DeletedAt,omitempty"`
}

// TableName returns the entity table name.
func (Brand) TableName() string {
	return "brands"
}

// NewBrand creates a new Brand with a unique ID.
func NewBrand(name, slug string) *Brand {
	now := time.Now().UTC()
	return &Brand{
		BrandUID:  rnd.GenerateUID(BrandUID),
		BrandName: name,
		BrandSlug: slug,
		CreatedAt: now,
		UpdatedAt: now,
	}
}

// BeforeCreate hook to set defaults.
func (m *Brand) BeforeCreate(_ *gorm.DB) error {
	if m.BrandUID == "" {
		m.BrandUID = rnd.GenerateUID(BrandUID)
	}
	return nil
}

// Create inserts the brand into the database.
func (m *Brand) Create() error {
	return Db().Create(m).Error
}

// Save updates the existing brand in the database.
func (m *Brand) Save() error {
	return Db().Save(m).Error
}

// Delete soft-deletes the brand.
func (m *Brand) Delete() error {
	return Db().Delete(m).Error
}

// Deleted checks if the brand has been soft-deleted.
func (m *Brand) Deleted() bool {
	return m.DeletedAt.Valid
}

// FindBrandBySlug finds a brand by slug.
func FindBrandBySlug(slug string) *Brand {
	var brand Brand
	if err := Db().Where("brand_slug = ? AND deleted_at IS NULL", slug).First(&brand).Error; err != nil {
		return nil
	}
	return &brand
}
