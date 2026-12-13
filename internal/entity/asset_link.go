package entity

import "time"

// AssetLink grants a download of one approved managed revision. The raw
// capability is sent only in the creation response and cannot be recovered.
type AssetLink struct {
	LinkUID    string `gorm:"column:link_uid;type:bytes;size:42;primaryKey" json:"UID"`
	AssetUID   string `gorm:"column:asset_uid;type:bytes;size:42;index" json:"-"`
	VersionUID string `gorm:"column:version_uid;type:bytes;size:42" json:"-"`
	Version    int
	TokenHash  string `gorm:"column:token_hash;size:64;uniqueIndex" json:"-" yaml:"-"`
	CreatedAt  time.Time
	CreatedBy  string    `gorm:"type:bytes;size:42"`
	ExpiresAt  time.Time `gorm:"index"`
}

func (AssetLink) TableName() string { return "asset_links" }
