package api

import (
	"errors"
	"path/filepath"
	"testing"

	"github.com/mattn/go-sqlite3"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// TestAssetWriteTransaction checks the exact contention window between a
// validation read and the first mutation using two independent connections.
func TestAssetWriteTransaction(t *testing.T) {
	path := filepath.Join(t.TempDir(), "writer.db")
	db, err := gorm.Open(sqlite.Open(path+"?_busy_timeout=0&_journal_mode=WAL"), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	require.NoError(t, err)
	pool, err := db.DB()
	require.NoError(t, err)
	pool.SetMaxOpenConns(2)
	t.Cleanup(func() { _ = pool.Close() })
	for _, stmt := range []string{
		"CREATE TABLE assets(id INTEGER PRIMARY KEY, version INTEGER)",
		"CREATE TABLE events(id INTEGER)",
		"CREATE TRIGGER versions AFTER UPDATE ON assets BEGIN INSERT INTO events VALUES(new.id); END",
		"INSERT INTO assets VALUES(1,1)",
	} {
		require.NoError(t, db.Exec(stmt).Error)
	}
	scalar := func(conn *gorm.DB, query string) int {
		t.Helper()
		var n int
		require.NoError(t, conn.Raw(query).Row().Scan(&n))
		return n
	}
	const version = "SELECT version FROM assets WHERE id=1"
	const events = "SELECT COUNT(*) FROM events"
	require.NoError(t, assetWriteTransaction(db, func(tx *gorm.DB) error {
		require.Equal(t, 1, scalar(tx, version))
		require.Zero(t, scalar(tx, events))
		require.Equal(t, 1, scalar(db, version))
		var busy sqlite3.Error
		err := db.Exec("UPDATE assets SET version=8 WHERE id=1").Error
		require.ErrorAs(t, err, &busy)
		require.Equal(t, sqlite3.ErrBusy, busy.Code)
		return tx.Exec("UPDATE assets SET version=2 WHERE id=1").Error
	}))
	require.Equal(t, 2, scalar(db, version))
	require.Equal(t, 1, scalar(db, events))

	// An existing read-only snapshot remains usable. Aborting an asset
	// transaction must roll back both the asset and its trigger effects.
	reader := db.Begin()
	require.NoError(t, reader.Error)
	defer reader.Rollback()
	require.Equal(t, 2, scalar(reader, version))
	abort := errors.New("cancel staged revision")
	err = assetWriteTransaction(db, func(tx *gorm.DB) error {
		require.NoError(t, tx.Exec("UPDATE assets SET version=3 WHERE id=1").Error)
		require.Equal(t, 3, scalar(tx, version))
		require.Equal(t, 2, scalar(tx, events))
		return abort
	})
	require.ErrorIs(t, err, abort)
	require.Equal(t, 2, scalar(reader, version))
	require.Equal(t, 2, scalar(db, version))
	require.Equal(t, 1, scalar(db, events))
}
