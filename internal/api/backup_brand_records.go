package api

import (
	"archive/zip"
	"context"
	"encoding/json"

	"gorm.io/gorm"

	"github.com/photoprism/photoprism/internal/entity"
)

// Keep the portable format independent of ORM JSON tags. In particular the
// export must never grant access, identify a reviewer or carry credentials.
type brandRecordCounts struct {
	Schema    int `json:"schema"`
	Brands    int `json:"brands"`
	Campaigns int `json:"campaigns"`
	Assets    int `json:"assets"`
}

type backupSwatch struct {
	Name string `json:"name"`
	Hex  string `json:"hex"`
}

type backupLogo struct {
	Name     string `json:"name"`
	AssetUID string `json:"asset_uid"`
}

type backupBrand struct {
	UID            string         `json:"uid"`
	Name           string         `json:"name"`
	Description    string         `json:"description,omitempty"`
	Revision       uint           `json:"revision"`
	Archived       bool           `json:"archived"`
	PrimaryColor   string         `json:"primary_color,omitempty"`
	SecondaryColor string         `json:"secondary_color,omitempty"`
	Palette        []backupSwatch `json:"palette,omitempty"`
	Typography     string         `json:"typography,omitempty"`
	Guidelines     string         `json:"guidelines,omitempty"`
	LogoAssetUID   string         `json:"logo_asset_uid,omitempty"`
	LogoVariants   []backupLogo   `json:"logo_variants,omitempty"`
}

type backupCampaign struct {
	UID      string `json:"uid"`
	BrandUID string `json:"brand_uid"`
	Name     string `json:"name"`
	Revision uint   `json:"revision"`
	Archived bool   `json:"archived"`
	Brief    string `json:"brief,omitempty"`
	DueDate  string `json:"due_date,omitempty"`
}

type backupAsset struct {
	UID         string  `json:"uid"`
	VersionUID  string  `json:"version_uid"`
	Title       string  `json:"title"`
	Caption     string  `json:"caption,omitempty"`
	Keywords    string  `json:"keywords,omitempty"`
	BrandUID    string  `json:"brand_uid,omitempty"`
	CampaignUID string  `json:"campaign_uid,omitempty"`
	ProjectUID  string  `json:"project_uid,omitempty"`
	PhotoUID    *string `json:"photo_uid,omitempty"`
	License     string  `json:"license"`
	RightsOwner string  `json:"rights_owner,omitempty"`
	CreditLine  string  `json:"credit_line,omitempty"`
	StartsAt    string  `json:"starts_at,omitempty"`
	ExpiresAt   string  `json:"expires_at"`
	Delivery    string  `json:"delivery,omitempty"`
}

func backupRecordStream[T any, R any](ctx context.Context, z *zip.Writer, db *gorm.DB, path string, count *int, project func(*T) R) error {
	entry, err := z.Create(path)
	if err != nil {
		return err
	}
	enc := json.NewEncoder(entry)
	var records []T
	return db.Unscoped().FindInBatches(&records, 100, func(_ *gorm.DB, _ int) error {
		for i := range records {
			if err := ctx.Err(); err != nil {
				return err
			}
			if err := enc.Encode(project(&records[i])); err != nil {
				return err
			}
			(*count)++
		}
		return nil
	}).Error
}

// Include archived records so historical versions remain traceable even
// after a campaign or kit is retired. Keep the ID for keyset paging only.
func backupBrandRecords(ctx context.Context, z *zip.Writer, db *gorm.DB, counts *brandRecordCounts) error {
	brands := db.Select("id, brand_uid, brand_name, brand_description, revision, deleted_at, primary_color, secondary_color, palette, typography, guidelines, logo_asset_id, logo_variants")
	if err := backupRecordStream(ctx, z, brands, "managed/brands.jsonl", &counts.Brands, func(b *entity.Brand) backupBrand {
		record := backupBrand{
			UID: b.BrandUID, Name: b.BrandName, Description: b.BrandDescription, Revision: b.Revision, Archived: !b.DeletedAt.IsZero(),
			PrimaryColor: b.PrimaryColor, SecondaryColor: b.SecondaryColor, Typography: b.Typography, Guidelines: b.Guidelines, LogoAssetUID: b.LogoAssetID,
		}
		for _, swatch := range b.Palette {
			record.Palette = append(record.Palette, backupSwatch{Name: swatch.Name, Hex: swatch.Hex})
		}
		for _, variant := range b.LogoVariants {
			record.LogoVariants = append(record.LogoVariants, backupLogo{Name: variant.Name, AssetUID: variant.AssetID})
		}
		return record
	}); err != nil {
		return err
	}
	campaigns := db.Select("id, campaign_uid, brand_id, campaign_name, revision, deleted_at, brief, due_date")
	if err := backupRecordStream(ctx, z, campaigns, "managed/campaigns.jsonl", &counts.Campaigns, func(c *entity.Campaign) backupCampaign {
		return backupCampaign{UID: c.CampaignUID, BrandUID: c.BrandID, Name: c.CampaignName, Revision: c.Revision,
			Archived: !c.DeletedAt.IsZero(), Brief: c.Brief, DueDate: c.DueDate}
	}); err != nil {
		return err
	}
	assets := db.Select("id, asset_uid, version_uid, asset_title, asset_caption, keywords, brand_id, campaign_id, project_id, photo_uid, license, rights_owner, credit_line, starts_at, expires_at, delivery").Where("version > 0")
	return backupRecordStream(ctx, z, assets, "managed/assets.jsonl", &counts.Assets, func(a *entity.Asset) backupAsset {
		return backupAsset{UID: a.AssetUID, VersionUID: a.VersionUID, Title: a.AssetTitle, Caption: a.AssetCaption,
			Keywords: a.Keywords, BrandUID: a.BrandID, CampaignUID: a.CampaignID, ProjectUID: a.ProjectID, PhotoUID: a.PhotoUID,
			License: a.License, RightsOwner: a.RightsOwner, CreditLine: a.CreditLine, StartsAt: a.StartsAt,
			ExpiresAt: a.ExpiresAt, Delivery: string(a.Delivery)}
	})
}
