package entity

import (
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"

	"github.com/photoprism/photoprism/internal/entity/migrate"
	"github.com/photoprism/photoprism/pkg/clean"
	"github.com/photoprism/photoprism/pkg/dsn"
)

// TestAssetTermIndex checks inserts, edits, deletions and the unindexed fallback.
func TestAssetTermIndex(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "search.db")), &gorm.Config{})
	require.NoError(t, err)
	pool, err := db.DB()
	require.NoError(t, err)
	t.Cleanup(func() { _ = pool.Close() })
	require.NoError(t, db.Exec("CREATE TABLE assets(id INTEGER PRIMARY KEY, asset_title TEXT, asset_caption TEXT, keywords TEXT, file_name TEXT, asset_folder TEXT, brand_id BLOB, campaign_id BLOB)").Error)
	require.NoError(t, db.Exec("INSERT INTO assets (id,asset_title,brand_id) VALUES(1, 'red carpet', 'midtown'),(2, 'yellow', 'soho')").Error)
	require.NoError(t, installAssetIndex(db))
	require.NoError(t, installAssetIndex(db))
	var enabled bool
	require.NoError(t, db.Raw("SELECT sqlite_compileoption_used('ENABLE_FTS5')").Row().Scan(&enabled))
	require.Equal(t, enabled, assetIndexAvailable(db))
	ids := func(terms ...string) []int {
		var rows []int
		q := FilterAssetTerms(db, db.Table("assets"), terms)
		require.NoError(t, q.Order("id").Pluck("id", &rows).Error)
		return rows
	}
	require.Equal(t, []int{1, 2}, ids("ox"))
	if !enabled {
		require.Equal(t, []int{1, 2}, ids("carpet"))
		return
	}
	require.Equal(t, []int{1}, ids("ARP", "TOWN"))
	require.NoError(t, db.Exec("UPDATE assets SET asset_folder = 'identity/packaging' WHERE id = 2").Error)
	require.Equal(t, []int{2}, ids("packaging"))
	require.NoError(t, db.Exec("UPDATE assets SET asset_folder = 'design' WHERE id = 2").Error)
	require.NoError(t, refreshAssetIndex(db, 1))
	require.Empty(t, ids("packaging"))
	require.NoError(t, db.Exec("UPDATE assets SET keywords = ? WHERE id = 2", `he"llo`).Error)
	require.Equal(t, []int{2}, ids(`he"llo`))
	require.NoError(t, refreshAssetIndex(db, 1))
	require.Equal(t, []int{2}, ids(`he"llo`))
	require.NoError(t, db.Exec("INSERT INTO assets(id,asset_caption) VALUES(3,'carpet')").Error)
	require.Equal(t, []int{1, 3}, ids("carpet"))
	require.NoError(t, db.Exec("DELETE FROM assets WHERE id=1").Error)
	require.Equal(t, []int{3}, ids("carpet"))
	require.NoError(t, db.Exec("DROP TRIGGER asset_mark_edit").Error)
	require.False(t, assetIndexAvailable(db))
	require.NoError(t, installAssetIndex(db))
	require.Equal(t, []int{3}, ids("carpet"))
}

// TestValidRecoverySearchSchema rejects partial indexes and every unrecognized trigger or view.
func TestValidRecoverySearchSchema(t *testing.T) {
	db := assetSearchFixture(t, 1)
	pool, err := db.DB()
	require.NoError(t, err)
	check := func(t *testing.T, want bool, edits ...string) {
		t.Helper()
		tx, err := pool.Begin()
		require.NoError(t, err)
		defer tx.Rollback()
		for _, edit := range edits {
			_, err = tx.Exec(edit)
			require.NoError(t, err)
		}
		require.Equal(t, want, ValidRecoverySearchSchema(tx))
	}
	check(t, true)
	check(t, false, "CREATE VIEW unexpected AS SELECT id FROM assets")
	check(t, false, "CREATE TRIGGER unexpected AFTER INSERT ON assets BEGIN SELECT 1; END")
	require.NoError(t, installAssetIndex(db))
	if !assetIndexAvailable(db) {
		return
	}
	check(t, true)
	t.Run("MissingTrigger", func(t *testing.T) {
		check(t, false, "DROP TRIGGER asset_mark_add")
	})
	t.Run("ModifiedBody", func(t *testing.T) {
		check(t, false, "DROP TRIGGER asset_mark_add",
			"CREATE TRIGGER asset_mark_add AFTER INSERT ON assets BEGIN SELECT 1; END")
	})
	t.Run("DifferentTable", func(t *testing.T) {
		check(t, false, "DROP TRIGGER asset_mark_remove",
			"CREATE TRIGGER asset_mark_remove AFTER DELETE ON asset_index_dirty BEGIN SELECT 1; END")
	})
	t.Run("ModifiedIndex", func(t *testing.T) {
		check(t, false, "DROP TABLE asset_index_dirty", "CREATE TABLE asset_index_dirty(id INTEGER)")
	})
	t.Run("AdditionalView", func(t *testing.T) {
		check(t, false, "CREATE VIEW unexpected AS SELECT id FROM assets")
	})
	t.Run("AdditionalTrigger", func(t *testing.T) {
		check(t, false, "CREATE TRIGGER unexpected AFTER INSERT ON assets BEGIN SELECT 1; END")
	})
}

// assetSearchFixture uses production SQLite types and the production query
// builder. Timestamps are deliberately shared by blocks of ten adjacent rows.
func assetSearchFixture(t testing.TB, count int) *gorm.DB {
	t.Helper()
	db, err := OpenDb(dsn.DriverSQLite3, filepath.Join(t.TempDir(), "assets.db"))
	require.NoError(t, err)
	t.Cleanup(func() { _ = CloseDb(db) })
	require.NoError(t, db.AutoMigrate(&Asset{}))
	require.NoError(t, db.Exec(`WITH RECURSIVE fixture(n) AS (
		VALUES(1) UNION ALL SELECT n+1 FROM fixture WHERE n < ?
	) INSERT INTO assets(id,asset_uid,asset_title,asset_caption,keywords,file_name,brand_id,campaign_id,version,updated_at)
	SELECT n, printf('a%015d',n), CASE WHEN n%10000=1 THEN 'rare needle photo' ELSE 'Campaign photo' END,
	'Studio product photography', 'brand, campaign', printf('photo-%d.jpg',n), 'brand', 'summer', 1,
	datetime('2025-01-01', printf('+%d seconds', n/10)) || '+00:00' FROM fixture`, count).Error)
	return db
}

// assetPageQuery matches the manager list view, including GORM's soft-delete
// predicate and the API's escaped substring filters.
func assetPageQuery(db *gorm.DB, term string, indexed bool, offset int, cursor *Asset) *gorm.DB {
	q := db.Model(&Asset{}).Where("version > 0")
	if cursor != nil {
		q = q.Where("(assets.updated_at, assets.id) < (?, ?)", cursor.UpdatedAt, cursor.ID)
	}
	if term != "" {
		if indexed {
			q = FilterAssetTerms(db, q, []string{term})
		}
		text := clean.SqlLikeAny(dsn.DialectSQLite, false, "asset_title", "asset_caption", "keywords", "file_name", "asset_folder")
		ids := clean.SqlLikeAny(dsn.DialectSQLite, true, "brand_id", "campaign_id")
		pattern := "%" + clean.SqlLike(term) + "%"
		q = q.Where("("+text+" OR "+ids+")", pattern, pattern, pattern, pattern, pattern, pattern, pattern)
	}
	return q.Order("updated_at DESC, id DESC").Offset(offset).Limit(101)
}

// assetQueryPlan explains the bound statement instead of approximating the
// ORM predicates with a hand-written SELECT.
func assetQueryPlan(t testing.TB, db, q *gorm.DB) string {
	t.Helper()
	stmt := q.Session(&gorm.Session{DryRun: true}).Find(&[]Asset{})
	require.NoError(t, stmt.Error)
	sql := stmt.Statement.SQL.String()
	require.Contains(t, sql, "deleted_at")
	var rows []struct{ Detail string }
	require.NoError(t, db.Raw("EXPLAIN QUERY PLAN "+sql, stmt.Statement.Vars...).Scan(&rows).Error)
	var details []string
	for _, row := range rows {
		details = append(details, row.Detail)
	}
	plan := strings.Join(details, " | ")
	t.Logf("plan: %s", plan)
	return plan
}

// TestAssetSearchMigration upgrades an existing library, then reopens the
// migration path to exercise idempotency with the optional extension present.
func TestAssetSearchMigration(t *testing.T) {
	db := assetSearchFixture(t, 250)
	require.NoError(t, db.AutoMigrate(&migrate.Migration{}))
	tables := Tables{"assets": &Asset{}}
	// A BrandPrism update can retain the same upstream release number.
	require.NoError(t, db.Migrator().DropIndex(&Asset{}, "idx_asset_live_page"))
	require.NoError(t, db.Exec("ALTER TABLE assets DROP COLUMN asset_folder").Error)
	require.NoError(t, tables.Migrate(db, migrate.Opt(false, false, nil)))
	require.True(t, db.Migrator().HasColumn(&Asset{}, "AssetFolder"))
	require.True(t, db.Migrator().HasIndex(&Asset{}, "idx_asset_live_page"))
	require.NoError(t, tables.Migrate(db, migrate.Options{AutoMigrate: true, Migrations: []string{"asset-index-test"}}))
	var enabled bool
	require.NoError(t, db.Raw("SELECT sqlite_compileoption_used('ENABLE_FTS5')").Row().Scan(&enabled))
	require.Equal(t, enabled, assetIndexAvailable(db))
	cursor := &Asset{ID: 246, UpdatedAt: time.Date(2025, 1, 1, 0, 0, 24, 0, time.UTC)}
	for _, pos := range []*Asset{nil, cursor} {
		plan := assetQueryPlan(t, db, assetPageQuery(db, "", false, 0, pos))
		require.Contains(t, plan, "idx_asset_live_page")
		require.NotContains(t, plan, "TEMP B-TREE")
		if pos != nil {
			require.Contains(t, plan, "updated_at<")
		}
	}
	plan := assetQueryPlan(t, db, assetPageQuery(db, "needle", true, 0, nil))
	if enabled {
		require.Contains(t, plan, "INTEGER PRIMARY KEY")
		require.Contains(t, plan, "asset_trigrams")
	}
	var page, offset []Asset
	require.NoError(t, assetPageQuery(db, "", false, 0, cursor).Find(&page).Error)
	require.NoError(t, assetPageQuery(db, "", false, 5, nil).Find(&offset).Error)
	require.Len(t, page, 101)
	require.Equal(t, offset, page)
	var matches []Asset
	require.NoError(t, assetPageQuery(db, "needle", true, 0, nil).Find(&matches).Error)
	require.Len(t, matches, 1)
	require.NoError(t, db.Delete(&matches[0]).Error)
	require.NoError(t, assetPageQuery(db, "needle", true, 0, nil).Find(&matches).Error)
	require.Empty(t, matches)
}

// TestAssetSearchLeavesWriterSnapshotValid interleaves a search with a real
// SQLite upload transaction after validation but before its first write. A
// read-side FTS refresh would invalidate that snapshot and return SQLITE_BUSY.
func TestAssetSearchLeavesWriterSnapshotValid(t *testing.T) {
	db := assetSearchFixture(t, 2)
	require.NoError(t, db.Exec("PRAGMA journal_mode=WAL").Error)
	require.NoError(t, installAssetIndex(db))
	if !assetIndexAvailable(db) {
		t.Skip("requires -tags sqlite_fts5")
	}
	pool, err := db.DB()
	require.NoError(t, err)
	pool.SetMaxOpenConns(2)
	require.NoError(t, db.Exec("UPDATE assets SET asset_title='rebranded' WHERE id=1").Error)
	require.NoError(t, db.Exec("INSERT INTO assets(id,asset_uid,asset_title,version) VALUES(3,'a000000000000003','fresh needle',1)").Error)
	writer := db.Begin()
	require.NoError(t, writer.Error)
	defer writer.Rollback()
	var count int
	require.NoError(t, writer.Raw("SELECT COUNT(*) FROM assets").Row().Scan(&count))
	require.Equal(t, 3, count)
	check := func() {
		t.Helper()
		for term, want := range map[string]uint{"needle": 3, "rebranded": 1} {
			var found []Asset
			require.NoError(t, assetPageQuery(db, term, true, 0, nil).Find(&found).Error)
			require.Len(t, found, 1, term)
			require.EqualValues(t, want, found[0].ID)
		}
	}
	check()
	require.NoError(t, writer.Exec("UPDATE assets SET version=2 WHERE id=2").Error)
	require.NoError(t, writer.Commit().Error)
	require.NoError(t, db.Raw("SELECT COUNT(*) FROM asset_index_dirty").Row().Scan(&count))
	require.Equal(t, 2, count)
	require.NoError(t, refreshAssetIndex(db, 1))
	check()
}

// TestAssetSearchWrites verifies that imports keep the queue bounded, even
// before a first search. SQL writes that skip hooks remain visible immediately.
func TestAssetSearchWrites(t *testing.T) {
	db := assetSearchFixture(t, 1)
	require.NoError(t, installAssetIndex(db))
	assets := make([]Asset, 1200)
	for i := range assets {
		assets[i] = Asset{AssetTitle: "Collection %_sample", Version: 1}
	}
	require.NoError(t, db.CreateInBatches(&assets, 100).Error)
	if assetIndexAvailable(db) {
		var pending int
		require.NoError(t, db.Raw("SELECT COUNT(*) FROM asset_index_dirty").Row().Scan(&pending))
		require.Less(t, pending, 64)
	}
	plan := assetQueryPlan(t, db, assetPageQuery(db, "Collection", true, 0, nil))
	require.Contains(t, plan, "idx_asset_live_page")
	trigger := errors.New("abort transaction")
	require.ErrorIs(t, db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&Asset{}).Where("id > 1").Update("asset_title", "uncommitted").Error; err != nil {
			return err
		}
		return trigger
	}), trigger)
	var matches []Asset
	require.NoError(t, assetPageQuery(db, "%_sample", true, 0, nil).Find(&matches).Error)
	require.Len(t, matches, 101)
	require.NoError(t, db.Exec("UPDATE assets SET asset_title = 'recently modified' WHERE id > 1").Error)
	require.NoError(t, assetPageQuery(db, "modified", true, 0, nil).Find(&matches).Error)
	require.Len(t, matches, 101)
	require.NoError(t, assetPageQuery(db, "Collection", true, 0, nil).Find(&matches).Error)
	require.Empty(t, matches)
}

// BenchmarkAssetSearch compares equally sized result sets, including database
// reads and GORM materialization. No HTTP, network, or media decoding is timed.
func BenchmarkAssetSearch(b *testing.B) {
	db := assetSearchFixture(b, 100000)
	require.NoError(b, installAssetIndex(db))
	if !assetIndexAvailable(db) {
		b.Skip("requires -tags sqlite_fts5")
	}
	var cursor Asset
	require.NoError(b, assetPageQuery(db, "", false, 89999, nil).Limit(1).Find(&cursor).Error)
	for _, tc := range []struct {
		name, term string
		indexed    bool
		offset     int
		cursor     *Asset
		expected   int
	}{
		{"SelectiveScan", "needle", false, 0, nil, 10},
		{"SelectiveIndexed", "needle", true, 0, nil, 10},
		{"CommonTerm", "photo", true, 0, nil, 101},
		{"Offset90000", "", false, 90000, nil, 101},
		{"Keyset90000", "", false, 0, &cursor, 101},
	} {
		b.Run(tc.name, func(b *testing.B) {
			assetQueryPlan(b, db, assetPageQuery(db, tc.term, tc.indexed, tc.offset, tc.cursor))
			b.ReportAllocs()
			for b.Loop() {
				var assets []Asset
				err := assetPageQuery(db, tc.term, tc.indexed, tc.offset, tc.cursor).Find(&assets).Error
				if err != nil || len(assets) != tc.expected {
					b.Fatalf("rows=%d err=%v", len(assets), err)
				}
			}
		})
	}
}
