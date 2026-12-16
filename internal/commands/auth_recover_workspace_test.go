package commands

import (
	"bytes"
	"database/sql"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"

	"github.com/photoprism/photoprism/internal/auth/tokens"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/entity/migrate"
)

const recoveryFixturePassword = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n"

// recoveryFixture keeps the workspace independent of the shared test database.
func recoveryFixture(t *testing.T, preview bool) (string, *sql.DB) {
	t.Helper()
	root := t.TempDir()
	for _, dir := range []string{"storage/config/keys", "originals", "import"} {
		require.NoError(t, os.MkdirAll(filepath.Join(root, dir), 0700))
	}
	require.NoError(t, os.WriteFile(filepath.Join(root, "admin-password"), []byte(recoveryFixturePassword), 0600))
	require.NoError(t, os.WriteFile(filepath.Join(root, "storage/config/keys/signing.key"), make([]byte, tokens.KeyLen), 0600))
	require.NoError(t, os.WriteFile(filepath.Join(root, "storage/config/options.yml"), []byte("NodeUUID: 12345678-1234-1234-1234-123456789abc\n"), 0600))
	g, err := gorm.Open(sqlite.Open(filepath.Join(root, "storage/index.db")), &gorm.Config{DisableForeignKeyConstraintWhenMigrating: true})
	require.NoError(t, err)
	db, err := g.DB()
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	for _, table := range []string{"auth_users", "passwords", "passcodes", "auth_sessions", "auth_grants", "auth_codes",
		"auth_users_shares", "asset_links", "links", "auth_clients", "brands", "services", "assets"} {
		require.NoError(t, g.Migrator().CreateTable(entity.Entities[table]))
	}
	exec := func(query string) {
		t.Helper()
		_, err := db.Exec(query)
		require.NoError(t, err)
	}
	for _, table := range []string{"passcodes", "auth_sessions", "auth_grants", "auth_codes", "auth_users_shares", "asset_links", "links"} {
		exec("INSERT INTO " + table + " DEFAULT VALUES")
	}
	exec(`INSERT INTO auth_users(id,user_uid,user_name,auth_provider,user_role,super_admin,can_login,auth_method,preview_token,invite_token,reset_token,verify_token)
		VALUES(1,'u000000000000003','admin','local','admin',1,1,'2fa','old','old','old','old'),
		      (2,'u000000000000004','former','local','admin',1,1,'2fa','old','old','old','old')`)
	exec("INSERT INTO passwords(uid,hash) VALUES('u000000000000003','old'),('u000000000000004','old'),('c000000000000005','old')")
	exec("INSERT INTO auth_clients(client_uid,auth_enabled,refresh_token,id_token) VALUES('c000000000000005',1,'old','old')")
	exec("INSERT INTO services(acc_sync,acc_share,acc_key,acc_pass) VALUES(1,1,'old','old')")
	exec("INSERT INTO assets(asset_uid) VALUES('kept')")
	if preview {
		exec("ALTER TABLE brands DROP COLUMN public_kit")
		exec("ALTER TABLE auth_clients DROP COLUMN managed_agent")
		exec("INSERT INTO brands(brand_uid) VALUES('kept')")
	} else {
		require.NoError(t, g.Migrator().CreateTable(&entity.AgentPolicy{}))
		require.NoError(t, g.Migrator().CreateTable(&entity.SocialLink{}))
		require.NoError(t, g.Migrator().CreateTable(&entity.Passkey{}))
		exec(`INSERT INTO auth_passkeys(id,user_uid,name,credential,revision)
			VALUES('owner-key','u000000000000003','Device',x'01','old'),
			      ('member-key','u000000000000004','Device',x'02','old')`)
		exec("INSERT INTO auth_social_links(digest, user_uid, provider, binding) VALUES('example', 'previous', 'github', 'example')")
		exec("INSERT INTO agent_policies(client_uid,disabled) VALUES('c000000000000005',0)")
		exec("INSERT INTO brands(brand_uid,public_kit) VALUES('kept',1)")
		require.NoError(t, g.Migrator().CreateTable(&entity.Campaign{}))
		exec(`INSERT INTO campaigns(campaign_uid,brand_id,slug,brief,due_date,share_brief,revision,deleted_at)
			VALUES('shared','kept','launch','Keep this brief','2028-02-29',1,7,NULL),
			      ('private','kept','internal','Team only','',0,4,NULL),
			      ('archived','kept','old','Archived brief','',1,2,CURRENT_TIMESTAMP)`)
	}
	return root, db
}

func recoveryCount(t *testing.T, db *sql.DB, query string, want int) {
	t.Helper()
	var n int
	require.NoError(t, db.QueryRow("SELECT count(*) FROM "+query).Scan(&n))
	require.Equal(t, want, n, query)
}

func TestRecoverWorkspaceNetwork(t *testing.T) {
	lo := net.Interface{Name: "lo", Flags: net.FlagUp | net.FlagLoopback}
	local := []net.Addr{&net.IPNet{IP: net.IPv4(127, 0, 0, 1)}, &net.IPNet{IP: net.IPv6loopback}}
	require.True(t, recoveryNetworkIsolated([]net.Interface{lo}, local))
	require.True(t, recoveryNetworkIsolated([]net.Interface{lo, {Name: "gre0"}, {Name: "ip6tnl0"}}, local))
	require.False(t, recoveryNetworkIsolated(nil, nil))
	require.False(t, recoveryNetworkIsolated([]net.Interface{{Name: "lo"}}, local))
	require.False(t, recoveryNetworkIsolated([]net.Interface{lo, {Name: "eth0"}}, local))
	require.False(t, recoveryNetworkIsolated([]net.Interface{lo, {Name: "tunl0", Flags: net.FlagRunning}}, local))
	require.False(t, recoveryNetworkIsolated([]net.Interface{lo, {Name: "gre0", Flags: net.FlagUp}}, local))
	require.False(t, recoveryNetworkIsolated([]net.Interface{lo}, []net.Addr{&net.IPNet{IP: net.IPv4(192, 0, 2, 1)}}))
}

// TestRecoverWorkspace covers both a legacy database and the new access tables.
func TestRecoverWorkspace(t *testing.T) {
	for _, version := range []string{"preview", "current"} {
		t.Run(version, func(t *testing.T) {
			root, db := recoveryFixture(t, version == "preview")
			require.NoError(t, recoverWorkspace(root))
			for _, table := range []string{"passcodes", "auth_sessions", "auth_grants", "auth_codes", "auth_users_shares", "asset_links", "links"} {
				recoveryCount(t, db, table, 0)
			}
			recoveryCount(t, db, "auth_users WHERE id=1 AND can_login=1 AND super_admin=1 AND auth_method='default' AND preview_token NOT IN ('','old')", 1)
			recoveryCount(t, db, "auth_users WHERE id=2 AND can_login=0 AND super_admin=0 AND mcp=-1 AND webdav=0 AND preview_token=''", 1)
			recoveryCount(t, db, "auth_users WHERE invite_token='' AND reset_token='' AND verify_token=''", 2)
			recoveryCount(t, db, "auth_clients WHERE auth_enabled=0 AND refresh_token='' AND id_token=''", 1)
			recoveryCount(t, db, "services WHERE acc_sync=0 AND acc_share=0 AND acc_key='' AND acc_pass=''", 1)
			recoveryCount(t, db, "assets WHERE asset_uid='kept'", 1)
			recoveryCount(t, db, "brands WHERE brand_uid='kept'", 1)
			if version == "preview" {
				recoveryCount(t, db, "sqlite_master WHERE name='agent_policies'", 0)
				recoveryCount(t, db, "sqlite_master WHERE name='auth_social_links'", 0)
				recoveryCount(t, db, "sqlite_master WHERE name='auth_passkeys'", 0)
				recoveryCount(t, db, "sqlite_master WHERE name='campaigns'", 0)
				recoveryCount(t, db, "pragma_table_info('brands') WHERE name='public_kit'", 0)
			} else {
				recoveryCount(t, db, "brands WHERE public_kit=0", 1)
				recoveryCount(t, db, "agent_policies WHERE disabled=1", 1)
				recoveryCount(t, db, "auth_social_links", 0)
				recoveryCount(t, db, "auth_passkeys", 0)
				recoveryCount(t, db, "campaigns WHERE brand_id='kept' AND share_brief=0", 3)
				recoveryCount(t, db, "campaigns WHERE campaign_uid='shared' AND brief='Keep this brief' AND due_date='2028-02-29' AND revision=8", 1)
				recoveryCount(t, db, "campaigns WHERE campaign_uid='private' AND brief='Team only' AND revision=4", 1)
				recoveryCount(t, db, "campaigns WHERE campaign_uid='archived' AND deleted_at IS NOT NULL AND revision=3", 1)
			}

			require.NoError(t, checkRecoveryVolume(root))
			key, err := os.ReadFile(filepath.Join(root, "storage/config/keys/signing.key"))
			require.NoError(t, err)
			require.Len(t, key, tokens.KeyLen)
			require.False(t, bytes.Equal(key, make([]byte, tokens.KeyLen)))
			credential, err := os.ReadFile(filepath.Join(root, "admin-password"))
			require.NoError(t, err)
			require.False(t, string(credential) == recoveryFixturePassword)
			recoveryCount(t, db, "passwords", 1)
			var pw entity.Password
			require.NoError(t, db.QueryRow("SELECT hash FROM passwords WHERE uid='u000000000000003'").Scan(&pw.Hash))
			require.True(t, pw.Valid(strings.TrimSpace(string(credential))))
		})
	}
}

func TestRecoverWorkspaceBeforeCampaignSharing(t *testing.T) {
	root, db := recoveryFixture(t, true)
	_, err := db.Exec("CREATE TABLE campaigns (campaign_uid TEXT, brand_id TEXT)")
	require.NoError(t, err)
	_, err = db.Exec("INSERT INTO campaigns VALUES('old','kept')")
	require.NoError(t, err)
	require.NoError(t, recoverWorkspace(root))
	recoveryCount(t, db, "campaigns WHERE campaign_uid='old' AND brand_id='kept'", 1)
	recoveryCount(t, db, "pragma_table_info('campaigns') WHERE name IN ('share_brief','revision')", 0)
}

// migrateRecoverySearch runs the production asset migration before the offline command.
func migrateRecoverySearch(t *testing.T, db *sql.DB) {
	t.Helper()
	var supported bool
	require.NoError(t, db.QueryRow("SELECT sqlite_compileoption_used('ENABLE_FTS5')").Scan(&supported))
	if !supported {
		t.Skip("requires sqlite_fts5")
	}
	g, err := gorm.Open(sqlite.New(sqlite.Config{Conn: db}), &gorm.Config{DisableForeignKeyConstraintWhenMigrating: true})
	require.NoError(t, err)
	require.NoError(t, g.AutoMigrate(&migrate.Migration{}))
	tables := entity.Tables{"assets": &entity.Asset{}}
	require.NoError(t, tables.Migrate(g, migrate.Opt(false, false, nil)))
	recoveryCount(t, db, "sqlite_master WHERE type='trigger'", 3)
	// A historical migration clears sessions. Add one after that migration so
	// reset and owner renewal each exercise their own session policy.
	_, err = db.Exec("INSERT INTO auth_sessions DEFAULT VALUES")
	require.NoError(t, err)
	recoveryCount(t, db, "auth_sessions", 1)
}

// TestRecoverWorkspaceWithSearch checks that reset leaves the index and its triggers usable.
func TestRecoverWorkspaceWithSearch(t *testing.T) {
	root, db := recoveryFixture(t, false)
	migrateRecoverySearch(t, db)
	require.NoError(t, recoverWorkspace(root))
	recoveryCount(t, db, "auth_sessions", 0)
	recoveryCount(t, db, "auth_passkeys", 0)
	recoveryCount(t, db, "asset_trigrams", 1)
	_, err := db.Exec("UPDATE assets SET asset_folder='identity' WHERE asset_uid='kept'")
	require.NoError(t, err)
	recoveryCount(t, db, "asset_index_dirty", 1)
}

// TestRecoverWorkspaceRejectsUnsafeTarget ensures failed validation preserves the original data.
func TestRecoverWorkspaceRejectsUnsafeTarget(t *testing.T) {
	for _, problem := range []string{"linked key", "linked journal", "override", "wrong admin", "missing table", "trigger"} {
		t.Run(problem, func(t *testing.T) {
			root, db := recoveryFixture(t, false)
			password := filepath.Join(root, "admin-password")
			switch problem {
			case "linked key":
				require.NoError(t, os.Link(filepath.Join(root, "storage/config/keys/signing.key"), filepath.Join(root, "other")))
			case "linked journal":
				require.NoError(t, os.Symlink(password, filepath.Join(root, "storage/index.db-wal")))
			case "override":
				require.NoError(t, os.WriteFile(filepath.Join(root, "storage/config/defaults.yml"), []byte("Public: true"), 0600))
			case "wrong admin":
				_, err := db.Exec("UPDATE auth_users SET user_name='different' WHERE id=1")
				require.NoError(t, err)
			case "missing table":
				_, err := db.Exec("DROP TABLE services")
				require.NoError(t, err)
			case "trigger":
				_, err := db.Exec("CREATE TRIGGER unexpected AFTER UPDATE ON auth_users BEGIN DELETE FROM assets; END")
				require.NoError(t, err)
			}

			err := recoverWorkspace(root)
			require.Error(t, err)
			if problem == "linked journal" {
				// SQLite itself refuses to read the database with this sidecar present.
				require.ErrorIs(t, err, errRecoveryTarget)
				require.NoError(t, os.Remove(filepath.Join(root, "storage/index.db-wal")))
			}
			data, err := os.ReadFile(password)
			require.NoError(t, err)
			require.True(t, string(data) == recoveryFixturePassword)
			recoveryCount(t, db, "auth_sessions", 1)
			recoveryCount(t, db, "passwords", 3)
			recoveryCount(t, db, "assets", 1)
		})
	}
}

func TestRecoverWorkspaceRequiresManagedEnvironment(t *testing.T) {
	env := map[string]string{
		"PHOTOPRISM_ADMIN_USER": "admin", "PHOTOPRISM_ADMIN_PASSWORD_FILE": "/data/admin-password",
		"PHOTOPRISM_AUTH_MODE": "password", "PHOTOPRISM_PUBLIC": "false", "PHOTOPRISM_DATABASE_DRIVER": "sqlite",
		"PHOTOPRISM_STORAGE_PATH": "/data/storage", "PHOTOPRISM_CONFIG_PATH": "/data/storage/config",
	}
	get := func(k string) string { return env[k] }
	require.True(t, recoveryEnvironment(get))
	for _, key := range []string{"DATABASE_DSN", "DATABASE_DRIVER", "ADMIN_USER", "ADMIN_PASSWORD_FILE", "AUTH_MODE", "PUBLIC", "STORAGE_PATH", "CONFIG_PATH"} {
		name := "PHOTOPRISM_" + key
		old := env[name]
		env[name] = "unsupported"
		require.False(t, recoveryEnvironment(get))
		env[name] = old
	}
	_, err := RunWithTestContext(AuthRecoverWorkspaceCommand, []string{"recover-workspace"})
	require.ErrorContains(t, err, "--confirm")
}
