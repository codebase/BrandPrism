package entity

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestBrandPrismAssetLifecycle(t *testing.T) {
	db := Db().Begin()
	require.NoError(t, db.Error)
	defer db.Rollback()

	asset := &Asset{AssetType: AssetTypeImage}
	require.NoError(t, db.Create(asset).Error)
	require.NotEmpty(t, asset.AssetUID)
	require.Equal(t, ApprovalStateDraft, asset.ApprovalState)

	version := NewAssetVersion(asset.AssetUID, 1)
	require.NoError(t, db.Create(version).Error)
	var loaded Asset
	require.NoError(t, db.Preload("Versions").First(&loaded, asset.ID).Error)
	require.Len(t, loaded.Versions, 1)
	require.Equal(t, version.VersionUID, loaded.Versions[0].VersionUID)

	require.NoError(t, db.Delete(asset).Error)
	var count int64
	require.NoError(t, db.Model(&Asset{}).Where("id = ?", asset.ID).Count(&count).Error)
	require.Zero(t, count)
	var archived Asset
	require.NoError(t, db.Unscoped().First(&archived, asset.ID).Error)
	require.True(t, archived.Deleted())
}
