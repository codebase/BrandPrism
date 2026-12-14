package entity

import (
	"time"

	"gorm.io/gorm"

	"github.com/photoprism/photoprism/pkg/rnd"
)

const CampaignUID = byte('c')

// Campaign groups managed assets under one saved brand.
type Campaign struct {
	ID           uint   `gorm:"primaryKey" json:"-"`
	CampaignUID  string `gorm:"type:bytes;size:42;uniqueIndex" json:"UID"`
	BrandID      string `gorm:"type:bytes;size:42;uniqueIndex:idx_campaign_brand_slug" json:"BrandID"`
	CampaignName string `gorm:"type:VARCHAR(160)" json:"Name"`
	Revision     uint   `gorm:"default:1" json:"Revision"`
	// Only the authorized campaign detail and explicitly shared MCP response
	// may include the brief and due date. Kit listings carry names and IDs.
	Brief      string    `gorm:"type:TEXT" json:"-" yaml:"-"`
	DueDate    string    `gorm:"type:VARCHAR(10)" json:"-" yaml:"-"`
	ShareBrief bool      `gorm:"default:false" json:"-" yaml:"-"`
	Slug       string    `gorm:"type:VARCHAR(160);uniqueIndex:idx_campaign_brand_slug" json:"-"`
	CreatedBy  string    `gorm:"type:bytes;size:42" json:"-"`
	CreatedAt  time.Time `json:"-"`
	UpdatedAt  time.Time `json:"-"`
	DeletedAt  DeletedAt `gorm:"index" json:"-"`
}

func (Campaign) TableName() string { return "campaigns" }

func (m *Campaign) BeforeCreate(_ *gorm.DB) error {
	if m.CampaignUID == "" {
		m.CampaignUID = rnd.GenerateUID(CampaignUID)
	}
	return nil
}
