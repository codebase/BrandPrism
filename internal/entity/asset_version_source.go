package entity

// AssetVersionSource binds an agent's declaration to the submitted revision.
// The source can later move, disappear, or acquire new rights. Never expand
// this row directly into a response or copy it to a new revision.
type AssetVersionSource struct {
	VersionUID       string `gorm:"column:version_uid;type:bytes;size:42;primaryKey;autoIncrement:false" json:"-" yaml:"-"`
	SourceAssetUID   string `gorm:"column:source_asset_uid;type:bytes;size:42;primaryKey;autoIncrement:false" json:"-" yaml:"-"`
	SourceVersionUID string `gorm:"column:source_version_uid;type:bytes;size:42;index" json:"-" yaml:"-"`
	SourceVersion    int    `json:"-" yaml:"-"`
	BrandUID         string `gorm:"column:brand_uid;type:bytes;size:42" json:"-" yaml:"-"`
	Position         int    `json:"-" yaml:"-"`
	TermsHash        string `gorm:"type:varchar(64)" json:"-" yaml:"-"`
}

func (AssetVersionSource) TableName() string { return "asset_version_sources" }

// AssetSourceInfo is a reviewer-only projection. Unavailable sources only
// carry Status. Titles and credit lines come from the current visible asset.
type AssetSourceInfo struct {
	Status      string
	UID         string `json:"UID,omitempty"`
	VersionUID  string `json:"VersionUID,omitempty"`
	Version     int    `json:"Version,omitempty"`
	Title       string `json:"Title,omitempty"`
	Attribution string `json:"Attribution,omitempty"`
}
