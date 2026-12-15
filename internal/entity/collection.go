package entity

import (
	"time"

	"gorm.io/gorm"

	"github.com/photoprism/photoprism/pkg/rnd"
)

const (
	CollectionUID = byte('c')
)

// AssetCollection uses the numeric primary keys of the existing many-to-many
// association. Migration ignores relationships, so register its table explicitly.
type AssetCollection struct {
	AssetID      uint `gorm:"primaryKey;autoIncrement:false"`
	CollectionID uint `gorm:"primaryKey;autoIncrement:false;index"`
}

func (AssetCollection) TableName() string { return "asset_collections" }

// Collection represents a hierarchical or tagged set of assets.
type Collection struct {
	ID                    uint   `gorm:"primaryKey" yaml:"-"`
	CollectionUID         string `gorm:"type:bytes;size:42;uniqueIndex;" json:"UID" yaml:"UID"`
	CollectionName        string `gorm:"type:VARCHAR(255);index;" json:"Name" yaml:"Name"`
	CollectionSlug        string `gorm:"type:VARCHAR(255);index;" json:"Slug" yaml:"Slug"`
	CollectionDescription string `gorm:"type:TEXT;" json:"Description,omitempty" yaml:"Description,omitempty"`

	// Hierarchy
	ParentID string `gorm:"type:bytes;size:42;index;" json:"ParentID,omitempty" yaml:"ParentID,omitempty"`

	// Ownership
	BrandID string `gorm:"type:bytes;size:42;index;" json:"BrandID,omitempty" yaml:"BrandID,omitempty"`

	// Metadata
	CoverAssetID string `gorm:"type:bytes;size:42;" json:"CoverAssetID,omitempty" yaml:"CoverAssetID,omitempty"`
	AssetCount   int    `json:"AssetCount" yaml:"AssetCount"`

	// Audit
	CreatedBy string    `gorm:"type:bytes;size:42;index" json:"CreatedBy,omitempty" yaml:"CreatedBy,omitempty"`
	UpdatedBy string    `gorm:"type:bytes;size:42;index" json:"UpdatedBy,omitempty" yaml:"UpdatedBy,omitempty"`
	CreatedAt time.Time `json:"CreatedAt" yaml:"CreatedAt"`
	UpdatedAt time.Time `json:"UpdatedAt" yaml:"UpdatedAt"`
	DeletedAt DeletedAt `gorm:"index" json:"DeletedAt,omitempty" yaml:"DeletedAt,omitempty"`

	// Associations
	Assets []Asset `gorm:"many2many:asset_collections;" json:"Assets,omitempty" yaml:"-"`
}

// TableName returns the entity table name.
func (Collection) TableName() string {
	return "collections"
}

// NewCollection creates a new Collection with a unique ID.
func NewCollection(name, slug string) *Collection {
	now := time.Now().UTC()
	return &Collection{
		CollectionUID:  rnd.GenerateUID(CollectionUID),
		CollectionName: name,
		CollectionSlug: slug,
		CreatedAt:      now,
		UpdatedAt:      now,
	}
}

// BeforeCreate hook to set defaults.
func (m *Collection) BeforeCreate(_ *gorm.DB) error {
	if m.CollectionUID == "" {
		m.CollectionUID = rnd.GenerateUID(CollectionUID)
	}
	return nil
}

// Create inserts the collection into the database.
func (m *Collection) Create() error {
	return Db().Create(m).Error
}

// Save updates the existing collection in the database.
func (m *Collection) Save() error {
	return Db().Save(m).Error
}

// Delete soft-deletes the collection.
func (m *Collection) Delete() error {
	return Db().Delete(m).Error
}

// Deleted checks if the collection has been soft-deleted.
func (m *Collection) Deleted() bool {
	return m.DeletedAt.Valid
}
