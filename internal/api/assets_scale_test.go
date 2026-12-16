package api

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"net/url"
	"os"
	"slices"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// TestAssetScaleRehearsal is opt-in. It times authenticated handler calls on the
// disposable test database, including JSON encoding, without a network or media blobs.
func TestAssetScaleRehearsal(t *testing.T) {
	if os.Getenv("BRANDPRISM_SCALE_TEST") != "1" {
		t.Skip("set BRANDPRISM_SCALE_TEST=1 for the 100k SQLite rehearsal")
	}
	app, r, conf := NewApiTest()
	db := entity.Db()
	if db.Dialector.Name() != "sqlite" {
		t.Skip("SQLite only")
	}
	prepareConfigOptionsSuccessTest(t, conf)
	conf.Options().ReadOnly = false
	SearchAssets(r)
	token := AuthenticateAdmin(app, r)
	require.NotEmpty(t, token)
	deleteSessionOnCleanup(t, token)
	marker := "scale" + rnd.Base36(12)
	start := time.Now().UTC().Truncate(time.Second)
	const batch = 250
	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		for base := 0; base < 100000; base += batch {
			rows := make([]entity.Asset, batch)
			for i := range rows {
				n := base + i
				a := entity.NewAsset(entity.AssetTypeImage)
				a.AssetTitle = "Studio product photograph"
				a.AssetCaption = "Launch campaign"
				if n%10000 == 0 {
					a.AssetTitle += " " + marker
				}
				a.FileName = fmt.Sprintf("photo-%06d.jpg", n)
				a.FileSize = 1024
				a.MimeType = "image/jpeg"
				a.CreatedBy = marker
				a.VersionUID = rnd.GenerateUID(entity.AssetVersionUID)
				a.Version = 1
				a.UpdatedAt = start.Add(-time.Duration(n/10) * time.Second)
				rows[i] = *a
			}
			if err := tx.Create(&rows).Error; err != nil {
				return err
			}
		}
		return nil
	}))
	t.Cleanup(func() { db.Unscoped().Where("created_by = ?", marker).Delete(&entity.Asset{}) })
	read := func(path string, expected int) (string, time.Duration) {
		rr := httptest.NewRecorder()
		req := httptest.NewRequest("GET", "/api/v1/assets?count=100"+path, nil)
		header.SetAuthorization(req, token)
		began := time.Now()
		app.ServeHTTP(rr, req)
		elapsed := time.Since(began)
		require.Equal(t, 200, rr.Code)
		var rows []assetResponse
		require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &rows))
		require.Len(t, rows, expected)
		return rr.Header().Get("X-Next-Cursor"), elapsed
	}
	cursor, _ := read("&offset=89900", 100)
	require.NotEmpty(t, cursor)
	cases := []struct {
		name, path string
		count      int
	}{
		{"first", "", 100},
		{"selective", "&q=" + marker, 10},
		{"common", "&q=photograph", 100},
		{"deep", "&cursor=" + url.QueryEscape(cursor), 100},
	}
	for _, tc := range cases {
		read(tc.path, tc.count)
		times := make([]time.Duration, 40)
		for i := range times {
			_, times[i] = read(tc.path, tc.count)
		}
		slices.Sort(times)
		t.Logf("%s, 40 warm serial calls, p50 %s, p95 %s", tc.name, times[19], times[37])
	}
}
