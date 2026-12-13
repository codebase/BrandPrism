package entity

import (
	"time"

	"gorm.io/gorm"

	"github.com/photoprism/photoprism/pkg/rnd"
)

const (
	AssetRenditionUID = byte('r')
)

// RenditionPreset defines standard rendition sizes.
type RenditionPreset string

const (
	RenditionSmall  RenditionPreset = "small"  // 240x240
	RenditionMedium RenditionPreset = "medium" // 800x600
	RenditionLarge  RenditionPreset = "large"  // 1920x1080
	RenditionFull   RenditionPreset = "full"   // Original size
)

// AssetRendition represents a derived file from an AssetVersion.
type AssetRendition struct {
	ID           uint            `gorm:"primaryKey" yaml:"-"`
	RenditionUID string          `gorm:"type:bytes;size:42;uniqueIndex;" json:"UID" yaml:"UID"`
	AssetID      string          `gorm:"type:bytes;size:42;index;" json:"AssetID" yaml:"AssetID"`
	VersionID    string          `gorm:"type:bytes;size:42;index;" json:"VersionID,omitempty" yaml:"VersionID,omitempty"`
	Preset       RenditionPreset `gorm:"type:VARCHAR(20);index;" json:"Preset" yaml:"Preset"`
	StoragePath  string          `gorm:"type:VARCHAR(1024);" json:"StoragePath" yaml:"StoragePath"`
	FileHash     string          `gorm:"type:bytes;size:128;index;" json:"FileHash" yaml:"FileHash"`
	FileSize     int64           `json:"FileSize" yaml:"FileSize"`
	MimeType     string          `gorm:"type:VARCHAR(100);" json:"MimeType" yaml:"MimeType"`

	// Dimensions
	Width  int `json:"Width" yaml:"Width"`
	Height int `json:"Height" yaml:"Height"`

	// Watermarking
	WatermarkApplied bool   `json:"WatermarkApplied" yaml:"WatermarkApplied"`
	WatermarkID      string `gorm:"type:bytes;size:42;" json:"WatermarkID,omitempty" yaml:"WatermarkID,omitempty"`

	// Audit
	CreatedAt time.Time `json:"CreatedAt" yaml:"CreatedAt"`
}

// TableName returns the entity table name.
func (AssetRendition) TableName() string {
	return "asset_renditions"
}

// NewAssetRendition creates a new rendition.
func NewAssetRendition(assetID string, preset RenditionPreset) *AssetRendition {
	return &AssetRendition{
		RenditionUID: rnd.GenerateUID(AssetRenditionUID),
		AssetID:      assetID,
		Preset:       preset,
		CreatedAt:    time.Now().UTC(),
	}
}

// BeforeCreate hook to set defaults.
func (m *AssetRendition) BeforeCreate(_ *gorm.DB) error {
	if m.RenditionUID == "" {
		m.RenditionUID = rnd.GenerateUID(AssetRenditionUID)
	}
	return nil
}

// Create inserts the rendition into the database.
func (m *AssetRendition) Create() error {
	return Db().Create(m).Error
}

// Save updates the existing rendition.
func (m *AssetRendition) Save() error {
	return Db().Save(m).Error
}
