package entity

import (
	"time"

	"gorm.io/gorm"

	"github.com/photoprism/photoprism/pkg/rnd"
)

const (
	AssetUID = byte('a')
)

// AssetType represents the type of digital asset.
type AssetType string

const (
	AssetTypeImage    AssetType = "image"
	AssetTypeVideo    AssetType = "video"
	AssetTypeDocument AssetType = "document"
	AssetTypeVector   AssetType = "vector"
	AssetTypeAudio    AssetType = "audio"
	AssetTypeArchive  AssetType = "archive"
	AssetTypeOther    AssetType = "other"
)

// ApprovalState represents workflow state for asset approvals.
type ApprovalState string

const (
	ApprovalStateDraft     ApprovalState = "draft"
	ApprovalStateReview    ApprovalState = "in_review"
	ApprovalStateApproved  ApprovalState = "approved"
	ApprovalStateRejected  ApprovalState = "rejected"
	ApprovalStatePublished ApprovalState = "published"
)

// Asset represents a generic digital asset with version control and metadata.
type Asset struct {
	ID           uint      `gorm:"primaryKey;index:idx_asset_live_page,priority:3" yaml:"-"`
	AssetUID     string    `gorm:"type:bytes;size:42;uniqueIndex;" json:"UID" yaml:"UID"`
	AssetType    AssetType `gorm:"type:VARCHAR(20);index;" json:"Type" yaml:"Type"`
	AssetTitle   string    `gorm:"type:VARCHAR(255);" json:"Title" yaml:"Title"`
	AssetFolder  string    `gorm:"type:VARCHAR(1024);" json:"Folder,omitempty" yaml:"Folder,omitempty"`
	AssetCaption string    `gorm:"type:TEXT;" json:"Caption,omitempty" yaml:"Caption,omitempty"`
	Keywords     string    `gorm:"type:TEXT;" json:"Keywords,omitempty" yaml:"Keywords,omitempty"`
	MimeType     string    `gorm:"type:VARCHAR(100);" json:"MimeType" yaml:"MimeType"`
	FileSize     int64     `json:"FileSize" yaml:"FileSize"`
	FilePath     string    `gorm:"type:VARCHAR(1024);index;" json:"-" yaml:"FilePath"`
	FileName     string    `gorm:"type:VARCHAR(255);" json:"FileName" yaml:"FileName"`
	FileHash     string    `gorm:"type:bytes;size:128;index;" json:"FileHash" yaml:"FileHash"`

	// Relationships
	PhotoUID    *string `gorm:"column:photo_uid;type:bytes;size:42;uniqueIndex" json:"PhotoUID,omitempty"`
	Version     int     `gorm:"default:0" json:"Version"`
	VersionUID  string  `gorm:"column:version_uid;type:bytes;size:42" json:"VersionUID"`
	License     string  `gorm:"type:text" json:"License"`
	RightsOwner string  `gorm:"type:varchar(255)" json:"RightsOwner,omitempty"`
	CreditLine  string  `gorm:"type:varchar(512)" json:"CreditLine,omitempty"`
	StartsAt    string  `gorm:"type:varchar(10)" json:"StartsAt,omitempty"`
	Delivery    string  `gorm:"type:varchar(16)" json:"Delivery,omitempty"`
	ExpiresAt   string  `gorm:"type:varchar(10);index" json:"ExpiresAt"`
	BrandID     string  `gorm:"type:bytes;size:42;index;" json:"BrandID,omitempty" yaml:"BrandID,omitempty"`
	ProjectID   string  `gorm:"type:bytes;size:42;index;" json:"ProjectID,omitempty" yaml:"ProjectID,omitempty"`
	CampaignID  string  `gorm:"type:bytes;size:42;index;" json:"CampaignID,omitempty" yaml:"CampaignID,omitempty"`

	// Approval workflow
	ApprovalState ApprovalState `gorm:"type:VARCHAR(20);index;default:'draft'" json:"ApprovalState" yaml:"ApprovalState"`

	// Audit fields
	CreatedBy string    `gorm:"type:bytes;size:42;index" json:"CreatedBy,omitempty" yaml:"CreatedBy,omitempty"`
	UpdatedBy string    `gorm:"type:bytes;size:42;index" json:"UpdatedBy,omitempty" yaml:"UpdatedBy,omitempty"`
	CreatedAt time.Time `json:"CreatedAt" yaml:"CreatedAt"`
	UpdatedAt time.Time `gorm:"index:idx_asset_live_page,priority:2" json:"UpdatedAt" yaml:"UpdatedAt"`
	DeletedAt DeletedAt `gorm:"index;index:idx_asset_live_page,priority:1" json:"DeletedAt,omitempty" yaml:"DeletedAt,omitempty"`

	// Associations
	Versions    []AssetVersion `gorm:"foreignKey:AssetID;references:AssetUID" json:"Versions,omitempty" yaml:"-"`
	History     []AssetEvent   `gorm:"foreignKey:AssetID;references:AssetUID" json:"History,omitempty" yaml:"-"`
	Collections []Collection   `gorm:"many2many:asset_collections;" json:"Collections,omitempty" yaml:"-"`
}

// AssetEvent records who changed which revision. Events are append-only.
type AssetEvent struct {
	// Only the submitting client may read an explicitly shared decision.
	// The human-facing history needs the flag, never a client identifier.
	FeedbackGrantUID string `gorm:"column:feedback_grant_uid;type:bytes;size:42" json:"-" yaml:"-"`
	SharedWithAgent  bool   `gorm:"-" json:"SharedWithAgent,omitempty" yaml:"-"`
	ID               uint   `gorm:"primaryKey" json:"-"`
	AssetID          string `gorm:"column:asset_id;type:bytes;size:42;index" json:"-"`
	Version          int
	Action           string `gorm:"size:32"`
	Note             string `gorm:"type:text"`
	CreatedAt        time.Time
	CreatedBy        string `gorm:"type:bytes;size:42"`
}

func (AssetEvent) TableName() string { return "asset_events" }

// TableName returns the entity table name.
func (Asset) TableName() string {
	return "assets"
}

// NewAsset creates a new Asset with a unique ID.
func NewAsset(assetType AssetType) *Asset {
	now := time.Now().UTC()
	return &Asset{
		AssetUID:      rnd.GenerateUID(AssetUID),
		AssetType:     assetType,
		ApprovalState: ApprovalStateDraft,
		CreatedAt:     now,
		UpdatedAt:     now,
	}
}

// BeforeCreate hook to set defaults.
func (m *Asset) BeforeCreate(_ *gorm.DB) error {
	if m.AssetUID == "" {
		m.AssetUID = rnd.GenerateUID(AssetUID)
	}
	if m.ApprovalState == "" {
		m.ApprovalState = ApprovalStateDraft
	}
	return nil
}

// Create inserts the asset into the database.
func (m *Asset) Create() error {
	return Db().Create(m).Error
}

// Save updates the existing asset in the database.
func (m *Asset) Save() error {
	return Db().Save(m).Error
}

// Delete soft-deletes the asset.
func (m *Asset) Delete() error {
	return Db().Delete(m).Error
}

// Deleted checks if the asset has been soft-deleted.
func (m *Asset) Deleted() bool {
	return m.DeletedAt.Valid
}

// FindAsset finds an asset by UID.
func FindAsset(uid string) *Asset {
	var asset Asset
	if err := Db().Where("asset_uid = ?", uid).First(&asset).Error; err != nil {
		return nil
	}
	return &asset
}
