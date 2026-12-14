package entity

import (
	"time"

	"gorm.io/gorm"

	"github.com/photoprism/photoprism/pkg/rnd"
)

const (
	AssetVersionUID = byte('v')
)

// AssetVersion represents a version of an Asset with lineage tracking.
type AssetVersion struct {
	ID              uint      `gorm:"primaryKey" yaml:"-"`
	VersionUID      string    `gorm:"type:bytes;size:42;uniqueIndex;" json:"UID" yaml:"UID"`
	AssetID         string    `gorm:"type:bytes;size:42;index;" json:"AssetID" yaml:"AssetID"`
	VersionNumber   int       `gorm:"index;" json:"VersionNumber" yaml:"VersionNumber"`
	SourceVersionID string    `gorm:"type:bytes;size:42;index;" json:"SourceVersionID,omitempty" yaml:"SourceVersionID,omitempty"`
	ChangeNote      string    `gorm:"type:TEXT;" json:"ChangeNote,omitempty" yaml:"ChangeNote,omitempty"`
	StoragePath     string    `gorm:"type:VARCHAR(1024);" json:"-" yaml:"StoragePath"`
	FileName        string    `gorm:"type:VARCHAR(255)" json:"FileName"`
	MimeType        string    `gorm:"type:VARCHAR(100)" json:"MimeType"`
	AssetType       AssetType `gorm:"type:VARCHAR(20)" json:"Type"`
	FileHash        string    `gorm:"type:bytes;size:128;index;" json:"FileHash" yaml:"FileHash"`
	FileSize        int64     `json:"FileSize" yaml:"FileSize"`

	// AI generation tracking
	AIGenerated bool   `json:"AIGenerated" yaml:"AIGenerated"`
	AIModel     string `gorm:"type:VARCHAR(100);" json:"AIModel,omitempty" yaml:"AIModel,omitempty"`
	AIPrompt    string `gorm:"type:TEXT;" json:"AIPrompt,omitempty" yaml:"AIPrompt,omitempty"`
	// The kit is sampled at commit. Only explicit, verified pins establish
	// which references the submitting agent declared for this version.
	KitRevision     uint   `gorm:"default:0" json:"-" yaml:"-"`
	KitPinned       bool   `gorm:"default:false" json:"-" yaml:"-"`
	BriefRevision   uint   `gorm:"default:0" json:"-" yaml:"-"`
	BriefCampaignID string `gorm:"column:brief_campaign_id;type:bytes;size:42" json:"-" yaml:"-"`

	// Filled only for authorized reviewers from a matching submission receipt.
	Revisions        *SubmissionRevisions `gorm:"-" json:"Revisions,omitempty" yaml:"-"`
	SubmittedByAgent string               `gorm:"-" json:"SubmittedByAgent,omitempty" yaml:"-"`
	Sources          []AssetSourceInfo    `gorm:"-" json:"Sources,omitempty" yaml:"-"`

	// A review option belongs to this exact submission, never to a later
	// replacement. NULL keeps ordinary versions outside the unique slot index.
	ReviewBatchKey   *string `gorm:"column:review_batch_key;type:VARCHAR(64);uniqueIndex:idx_review_batch_option,priority:1" json:"-" yaml:"-"`
	ReviewOption     uint    `gorm:"column:review_option;default:0;uniqueIndex:idx_review_batch_option,priority:2" json:"-" yaml:"-"`
	ReviewBrandID    string  `gorm:"column:review_brand_id;type:bytes;size:42" json:"-" yaml:"-"`
	ReviewCampaignID string  `gorm:"column:review_campaign_id;type:bytes;size:42" json:"-" yaml:"-"`

	// Audit
	CreatedBy string    `gorm:"type:bytes;size:42;index" json:"CreatedBy,omitempty" yaml:"CreatedBy,omitempty"`
	CreatedAt time.Time `json:"CreatedAt" yaml:"CreatedAt"`

	// Associations
	Renditions []AssetRendition `gorm:"foreignKey:VersionID;references:VersionUID" json:"Renditions,omitempty" yaml:"-"`
}

// SubmissionRevisions compares one agent submission with the current references.
type SubmissionRevisions struct {
	KitRevision   uint
	KitPinned     bool
	KitChanged    bool `json:"KitChanged,omitempty"`
	BriefRevision uint `json:"BriefRevision,omitempty"`
	BriefChanged  bool `json:"BriefChanged,omitempty"`
}

// TableName returns the entity table name.
func (AssetVersion) TableName() string {
	return "asset_versions"
}

// NewAssetVersion creates a new version for an asset.
func NewAssetVersion(assetID string, versionNumber int) *AssetVersion {
	return &AssetVersion{
		VersionUID:    rnd.GenerateUID(AssetVersionUID),
		AssetID:       assetID,
		VersionNumber: versionNumber,
		CreatedAt:     time.Now().UTC(),
	}
}

// BeforeCreate hook to set defaults.
func (m *AssetVersion) BeforeCreate(_ *gorm.DB) error {
	if m.VersionUID == "" {
		m.VersionUID = rnd.GenerateUID(AssetVersionUID)
	}
	return nil
}

// Create inserts the version into the database.
func (m *AssetVersion) Create() error {
	return Db().Create(m).Error
}

// Save updates the existing version.
func (m *AssetVersion) Save() error {
	return Db().Save(m).Error
}
