package entity

import (
	"database/sql"
	"strings"
	"unicode/utf8"

	"gorm.io/gorm"

	"github.com/photoprism/photoprism/pkg/dsn"
)

// The index only narrows candidates. The original escaped LIKE filters and session scopes
// are always applied, including when concurrent edits have not been indexed yet.
const assetIndexSelect = `SELECT id, coalesce(asset_title,'') || ' ' || coalesce(asset_caption,'') ||
 ' ' || coalesce(keywords,'') || ' ' || coalesce(file_name,'') ||
 ' ' || coalesce(asset_folder,'') ||
 ' ' || coalesce(brand_id,'') || ' ' || coalesce(campaign_id,'') FROM assets`

// SQLite omits IF NOT EXISTS from sqlite_master. Share the exact definitions
// between migration and offline recovery, including the complete trigger bodies.
const (
	assetTrigramsDDL = `asset_trigrams USING fts5(body,tokenize='trigram',content='',contentless_delete=1)`
	assetDirtyDDL    = `asset_index_dirty(id INTEGER PRIMARY KEY)`
	assetAddDDL      = `asset_mark_add AFTER INSERT ON assets BEGIN INSERT INTO asset_index_dirty VALUES (new.id) ON CONFLICT DO NOTHING; END`
	assetEditDDL     = `asset_mark_edit AFTER UPDATE OF asset_title,asset_caption,keywords,file_name,asset_folder,brand_id,campaign_id ON assets BEGIN INSERT INTO asset_index_dirty VALUES (new.id) ON CONFLICT DO NOTHING; END`
	assetRemoveDDL   = `asset_mark_remove AFTER DELETE ON assets BEGIN INSERT INTO asset_index_dirty VALUES (old.id) ON CONFLICT DO NOTHING; END`
)

// ValidRecoverySearchSchema permits a legacy database or the complete managed search index.
// Check every trigger and view inside the exclusive reset transaction without executing
// schema SQL or running migrations on the recovered database.
func ValidRecoverySearchSchema(tx *sql.Tx) bool {
	type object struct{ kind, table, ddl string }
	expected := map[string]object{
		"asset_trigrams":    {"table", "asset_trigrams", "CREATE VIRTUAL TABLE " + assetTrigramsDDL},
		"asset_index_dirty": {"table", "asset_index_dirty", "CREATE TABLE " + assetDirtyDDL},
		"asset_mark_add":    {"trigger", "assets", "CREATE TRIGGER " + assetAddDDL},
		"asset_mark_edit":   {"trigger", "assets", "CREATE TRIGGER " + assetEditDDL},
		"asset_mark_remove": {"trigger", "assets", "CREATE TRIGGER " + assetRemoveDDL},
	}
	rows, err := tx.Query(`SELECT type, name, tbl_name, sql FROM sqlite_master
		WHERE type IN ('trigger','view') OR name COLLATE NOCASE IN
		('asset_trigrams','asset_index_dirty','asset_mark_add','asset_mark_edit','asset_mark_remove')`)
	if err != nil {
		return false
	}
	defer rows.Close()
	total := len(expected)
	for rows.Next() {
		var name string
		var found object
		if err := rows.Scan(&found.kind, &name, &found.table, &found.ddl); err != nil {
			return false
		}
		if want, known := expected[name]; !known || want != found {
			return false
		}
		delete(expected, name)
	}
	return rows.Err() == nil && (len(expected) == total || len(expected) == 0)
}

// assetIndexAvailable detects the optional SQLite extension and the complete trigger set.
func assetIndexAvailable(db *gorm.DB) bool {
	if db.Dialector.Name() != dsn.DialectSQLite {
		return false
	}
	var ok bool
	return db.Raw(`SELECT sqlite_compileoption_used('ENABLE_FTS5') AND count(*)=5 FROM sqlite_master WHERE name IN
 ('asset_trigrams','asset_index_dirty','asset_mark_add','asset_mark_edit','asset_mark_remove')
 AND (name <> 'asset_mark_edit' OR instr(sql,'asset_folder') > 0)`).Row().Scan(&ok) == nil && ok
}

// ensureAssetIndexes also runs on normal startup within an upstream release.
// AutoMigrate may have been skipped, or this build may be the first with FTS5.
func ensureAssetIndexes(db *gorm.DB, migrated bool) error {
	if !migrated {
		m := db.Migrator()
		if !m.HasTable(&Asset{}) {
			return nil
		}
		if !m.HasColumn(&Asset{}, "AssetFolder") {
			if err := m.AddColumn(&Asset{}, "AssetFolder"); err != nil {
				return err
			}
		}
		if !m.HasIndex(&Asset{}, "idx_asset_live_page") {
			if err := m.CreateIndex(&Asset{}, "idx_asset_live_page"); err != nil {
				return err
			}
		}
	}
	return installAssetIndex(db)
}

// installAssetIndex builds the index atomically after ORM migrations. Plain triggers
// keep writes compatible with older binaries without FTS5, including after rollback.
func installAssetIndex(db *gorm.DB) error {
	if db.Dialector.Name() != dsn.DialectSQLite || assetIndexAvailable(db) {
		return nil
	}
	var supported bool
	if db.Raw("SELECT sqlite_compileoption_used('ENABLE_FTS5')").Row().Scan(&supported) != nil || !supported {
		return nil
	}
	return db.Transaction(func(tx *gorm.DB) error {
		for _, sql := range []string{
			"CREATE VIRTUAL TABLE IF NOT EXISTS " + assetTrigramsDDL,
			"CREATE TABLE IF NOT EXISTS " + assetDirtyDDL,
			"CREATE TRIGGER IF NOT EXISTS " + assetAddDDL,
			`DROP TRIGGER IF EXISTS asset_mark_edit`,
			"CREATE TRIGGER " + assetEditDDL,
			"CREATE TRIGGER IF NOT EXISTS " + assetRemoveDDL,
			`DELETE FROM asset_trigrams`,
			`INSERT INTO asset_trigrams(rowid,body) ` + assetIndexSelect,
			`DELETE FROM asset_index_dirty`,
		} {
			if err := tx.Exec(sql).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

// refreshAssetIndex drains one bounded batch. Until commit, dirty rows remain visible
// through the candidate union, so concurrent searches never rely on stale postings.
func refreshAssetIndex(db *gorm.DB, threshold int) error {
	var dirty bool
	if err := db.Raw("SELECT EXISTS(SELECT 1 FROM asset_index_dirty LIMIT 1 OFFSET ?)", threshold-1).Row().Scan(&dirty); err != nil || !dirty {
		return err
	}
	const pending = "SELECT id FROM asset_index_dirty ORDER BY id LIMIT 512"
	return db.Transaction(func(tx *gorm.DB) error {
		for _, stmt := range []string{
			"DELETE FROM asset_trigrams WHERE rowid IN (" + pending + ")",
			"INSERT INTO asset_trigrams(rowid,body) " + assetIndexSelect + " WHERE id IN (" + pending + ")",
			"DELETE FROM asset_index_dirty WHERE id IN (" + pending + ")",
		} {
			if err := tx.Exec(stmt).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

// AfterSave amortizes indexing during normal GORM imports. The dirty trigger
// runs once per row, but we do bounded work just once per statement, even for
// CreateInBatches. The outer transaction rolls back the postings with the asset.
// If maintenance fails, dirty rows still participate in reads.
func (*Asset) AfterSave(tx *gorm.DB) error {
	if tx.DryRun || tx.Statement.CurDestIndex != 0 || !assetIndexAvailable(tx) {
		return nil
	}
	if err := refreshAssetIndex(tx, 64); err != nil {
		log.Debugf("assets: deferred search index refresh (%s)", err)
	}
	return nil
}

// FilterAssetTerms selects candidates without writing. Refreshing from a search
// can block a concurrent upload when its SQLite transaction promotes a read
// lock to a write lock. AfterSave batches the work. Until then, the dirty IDs
// and the caller's exact LIKE predicates cover both new and stale postings.
func FilterAssetTerms(db, q *gorm.DB, terms []string) *gorm.DB {
	phrases := make([]string, 0, len(terms))
	for _, t := range terms {
		if utf8.ValidString(t) && utf8.RuneCountInString(t) >= 3 && !strings.ContainsRune(t, 0) {
			phrases = append(phrases, `"`+strings.ReplaceAll(t, `"`, `""`)+`"`)
		}
	}
	if len(phrases) == 0 || !assetIndexAvailable(db) {
		return q
	}
	// A common phrase or large import backlog can produce almost every row.
	// In that case the ordered page index with the original LIKE predicates
	// is cheaper than collecting and sorting the candidate set.
	match := strings.Join(phrases, " AND ")
	const candidates = `SELECT rowid FROM asset_trigrams WHERE asset_trigrams MATCH ?
 UNION ALL SELECT id FROM asset_index_dirty`
	var broad bool
	if err := db.Raw("SELECT EXISTS("+candidates+" LIMIT 1 OFFSET 1024)", match).Row().Scan(&broad); err != nil || broad {
		return q
	}
	// On selective terms SQLite otherwise walks the entire deleted_at index
	// to satisfy ORDER BY. NOT INDEXED still allows integer primary-key seeks.
	// Repeat the candidate query with the permission predicates in one snapshot.
	return q.Table("assets AS assets NOT INDEXED").Where("assets.id IN ("+candidates+")", match)
}
