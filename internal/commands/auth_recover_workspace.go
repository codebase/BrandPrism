package commands

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"syscall"

	_ "github.com/mattn/go-sqlite3"
	"github.com/urfave/cli/v2"

	"github.com/photoprism/photoprism/internal/auth/tokens"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/fs"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// AuthRecoverWorkspaceCommand is invoked by the release manager only on a disposable clone.
// Never initialize the application or run migrations against a rollback database.
var AuthRecoverWorkspaceCommand = &cli.Command{
	Name:  "recover-workspace",
	Usage: "Revokes restored access and replaces the owner credential on an offline BrandPrism volume clone",
	Flags: []cli.Flag{&cli.BoolFlag{Name: "confirm", Usage: "confirm this is a disposable offline copy"}},
	Action: func(ctx *cli.Context) error {
		if !ctx.Bool("confirm") || !slices.Equal(os.Args[1:], []string{"auth", "recover-workspace", "--confirm"}) ||
			!recoveryEnvironment(os.Getenv) || !isolatedRecoveryContainer() {
			return errors.New("workspace recovery requires --confirm and the isolated BrandPrism recovery container")
		}
		if err := recoverWorkspace("/data"); err != nil {
			// SQL and filesystem errors can contain sensitive values from the snapshot.
			return errors.New("workspace recovery failed; discard this copy without starting it")
		}
		fmt.Fprintln(ctx.App.Writer, "Workspace access reset.")
		return nil
	},
}

func recoveryEnvironment(getenv func(string) string) bool {
	for key, expected := range map[string]string{
		"ADMIN_USER": "admin", "ADMIN_PASSWORD_FILE": "/data/admin-password",
		"AUTH_MODE": "password", "PUBLIC": "false", "DATABASE_DRIVER": "sqlite",
		"STORAGE_PATH": "/data/storage", "CONFIG_PATH": "/data/storage/config",
		"ADMIN_PASSWORD": "", "DATABASE_DSN": "", "DATABASE_NAME": "", "DATABASE_SERVER": "",
		"OPTIONS_YAML": "", "DEFAULTS_YAML": "",
	} {
		if getenv("PHOTOPRISM_"+key) != expected {
			return false
		}
	}
	return true
}

// Docker Desktop can expose dormant kernel tunnel devices even with --network none.
// Check the actual interfaces and addresses. sysfs also lists non-device entries.
func recoveryNetworkIsolated(ifaces []net.Interface, addrs []net.Addr) bool {
	loopback := false
	for _, iface := range ifaces {
		switch iface.Name {
		case "lo":
			if iface.Flags&net.FlagLoopback == 0 {
				return false
			}
			loopback = true
		case "erspan0", "gre0", "gretap0", "ip6_vti0", "ip6gre0", "ip6tnl0", "ip_vti0", "sit0", "tunl0":
			if iface.Flags&(net.FlagUp|net.FlagRunning) != 0 {
				return false
			}
		default:
			return false
		}
	}
	for _, addr := range addrs {
		if ip, ok := addr.(*net.IPNet); !ok || !ip.IP.IsLoopback() {
			return false
		}
	}
	return loopback
}

func isolatedRecoveryContainer() bool {
	if runtime.GOOS != "linux" || os.Geteuid() != 10001 || os.Getegid() != 10001 {
		return false
	}
	ifaces, err := net.Interfaces()
	if err != nil {
		return false
	}
	addrs, err := net.InterfaceAddrs()
	if err != nil || !recoveryNetworkIsolated(ifaces, addrs) {
		return false
	}
	mounts, err := os.ReadFile("/proc/self/mountinfo")
	if err != nil {
		return false
	}
	// Refuse nested mounts or a writable image directory masquerading as the volume.
	mounted := false
	for line := range strings.SplitSeq(string(mounts), "\n") {
		fields := strings.Fields(line)
		if len(fields) < 6 {
			continue
		}
		if strings.HasPrefix(fields[4], "/data/") {
			return false
		}
		if fields[4] == "/data" {
			mounted = slices.Contains(strings.Split(fields[5], ","), "rw")
		}
	}
	return mounted
}

var errRecoveryTarget = errors.New("unsupported workspace recovery target")

// Match the launcher's managed volume layout. Never follow a link to a different
// database, attached journal, credential, or configuration.
func checkRecoveryVolume(root string) error {
	for _, dir := range []string{"", "originals", "import", "storage", "storage/config", "storage/config/keys"} {
		info, err := os.Lstat(filepath.Join(root, dir))
		if dir == "storage/config/keys" && errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil || !info.IsDir() || !ownedRecoveryPath(info) {
			return errRecoveryTarget
		}
	}
	for _, path := range []string{"admin-password", "storage/index.db", "storage/index.db-wal", "storage/index.db-shm",
		"storage/index.db-journal", "storage/config/keys/signing.key", "storage/config/options.yml",
		"storage/config/options.yaml", "storage/config/defaults.yml", "storage/config/defaults.yaml"} {
		name := filepath.Join(root, path)
		info, err := os.Lstat(name)
		if errors.Is(err, os.ErrNotExist) && path != "admin-password" && path != "storage/index.db" {
			continue
		}
		if err != nil || !info.Mode().IsRegular() || !ownedRecoveryPath(info) || info.Sys().(*syscall.Stat_t).Nlink != 1 {
			return errRecoveryTarget
		}
		switch path {
		case "admin-password":
			if info.Mode().Perm() != 0600 || info.Size() != 49 {
				return errRecoveryTarget
			}
			if b, err := os.ReadFile(name); err != nil || !regexp.MustCompile("^[0-9a-f]{48}\\n$").Match(b) {
				return errRecoveryTarget
			}
		case "storage/config/options.yml":
			if info.Size() != 47 {
				return errRecoveryTarget
			}
			b, err := os.ReadFile(name)
			if err != nil || !strings.HasPrefix(string(b), "NodeUUID: ") || !rnd.IsCanonicalUUID(strings.ToLower(strings.TrimSuffix(string(b[10:]), "\n"))) {
				return errRecoveryTarget
			}
		case "storage/config/options.yaml", "storage/config/defaults.yml", "storage/config/defaults.yaml":
			return errRecoveryTarget
		case "storage/index.db":
			if info.Size() == 0 {
				return errRecoveryTarget
			}
		}
	}
	return nil
}

func ownedRecoveryPath(info os.FileInfo) bool {
	stat, ok := info.Sys().(*syscall.Stat_t)
	return ok && int(stat.Uid) == os.Geteuid() && info.Mode().Perm()&0022 == 0
}

func recoverWorkspace(root string) error {
	if err := checkRecoveryVolume(root); err != nil {
		return err
	}

	// mode=rw never creates a missing index. A busy or unsupported DB must fail.
	db, err := sql.Open("sqlite3", "file:"+filepath.Join(root, "storage/index.db")+"?mode=rw&_txlock=exclusive&_busy_timeout=0&_synchronous=FULL")
	if err != nil {
		return err
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, err = db.Exec("PRAGMA trusted_schema=OFF"); err != nil {
		return err
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	var secret [24]byte
	var key [tokens.KeyLen]byte
	rand.Read(secret[:])
	rand.Read(key[:])
	password := hex.EncodeToString(secret[:])
	if err = resetWorkspaceAccess(tx, password); err != nil {
		return err
	}

	// The launcher refuses to serve an existing volume without admin-password.
	// Remove it only after every SQL statement succeeds and install the new one
	// last. Any failure after this point requires discarding the clone.
	credential := filepath.Join(root, "admin-password")
	keyDir := filepath.Join(root, "storage/config", fs.KeysDir)
	if err = os.Remove(credential); err != nil {
		return err
	}
	if err = os.MkdirAll(keyDir, 0700); err != nil {
		return err
	}
	if err = writeRecoverySecret(filepath.Join(keyDir, fs.SigningKeyFile), key[:]); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	return writeRecoverySecret(credential, []byte(password+"\n"))
}

func writeRecoverySecret(path string, value []byte) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".recover-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(value); err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

// resetWorkspaceAccess revokes restored grants after validating the owner and schema.
func resetWorkspaceAccess(tx *sql.Tx, password string) error {
	var count int
	var owner string
	if !entity.ValidRecoverySearchSchema(tx) {
		return errRecoveryTarget
	}
	if err := tx.QueryRow(`SELECT count(*) FROM auth_users WHERE lower(user_name)='admin' OR id=1`).Scan(&count); err != nil || count != 1 {
		return errRecoveryTarget
	}
	if err := tx.QueryRow(`SELECT user_uid FROM auth_users WHERE id=1 AND user_name='admin' AND super_admin=1
		AND user_role='admin' AND auth_provider='local' AND deleted_at IS NULL`).Scan(&owner); err != nil || !rnd.IsUID(owner, entity.UserUID) {
		return errRecoveryTarget
	}
	pw := entity.Password{UID: owner}
	if err := pw.SetPassword(password, false); err != nil {
		return err
	}

	// These tables exist in both the original preview and current managed images.
	// passwords holds account hashes and client secrets. App passwords are sessions.
	for _, statement := range []string{
		"DELETE FROM auth_sessions", "DELETE FROM auth_grants", "DELETE FROM auth_codes",
		"DELETE FROM passwords", "DELETE FROM passcodes", "DELETE FROM auth_users_shares",
		"DELETE FROM links", "DELETE FROM asset_links",
		"UPDATE auth_clients SET auth_enabled=0, refresh_token='', id_token=''",
		"UPDATE services SET acc_sync=0, acc_share=0, acc_key='', acc_pass='', sync_upload=0, sync_download=0",
		"UPDATE auth_users SET preview_token='', invite_token='', verify_token='', reset_token=''",
		"UPDATE auth_users SET can_login=0, super_admin=0, webdav=0, mcp=-1, can_invite=0 WHERE id<>1",
	} {
		if _, err := tx.Exec(statement); err != nil {
			return err
		}
	}
	// Later releases added publishing and managed agents. Preserve the original
	// schema when rolling back to a preview that predates those features.
	// A recovered copy must not retain any snapshot-era sign-in links.
	if err := tx.QueryRow("SELECT count(*) FROM sqlite_master WHERE name='auth_social_links' COLLATE NOCASE").Scan(&count); err != nil {
		return err
	} else if count > 0 {
		if _, err = tx.Exec("DELETE FROM auth_social_links"); err != nil {
			return err
		}
	}
	if err := tx.QueryRow("SELECT count(*) FROM sqlite_master WHERE name='auth_passkeys' COLLATE NOCASE").Scan(&count); err != nil {
		return err
	} else if count > 0 {
		if _, err = tx.Exec("DELETE FROM auth_passkeys"); err != nil {
			return err
		}
	}
	if err := tx.QueryRow("SELECT count(*) FROM sqlite_master WHERE name='agent_policies' COLLATE NOCASE").Scan(&count); err != nil {
		return err
	} else if count > 0 {
		if _, err = tx.Exec("UPDATE agent_policies SET disabled=1"); err != nil {
			return err
		}
	}
	if err := tx.QueryRow("SELECT count(*) FROM pragma_table_info('brands') WHERE name='public_kit' COLLATE NOCASE").Scan(&count); err != nil {
		return err
	} else if count > 0 {
		if _, err = tx.Exec("UPDATE brands SET public_kit=0"); err != nil {
			return err
		}
	}
	// A new agent must not inherit snapshot-era brief sharing. Invalidate
	// only previously shared revisions, including those on archived campaigns.
	if err := tx.QueryRow("SELECT count(*) FROM pragma_table_info('campaigns') WHERE name='share_brief' COLLATE NOCASE").Scan(&count); err != nil {
		return err
	} else if count > 0 {
		if _, err = tx.Exec("UPDATE campaigns SET share_brief=0, revision=COALESCE(revision,1)+1 WHERE share_brief<>0"); err != nil {
			return err
		}
	}
	if _, err := tx.Exec("UPDATE auth_users SET can_login=1, auth_method='default', preview_token=? WHERE id=1", entity.GenerateToken()); err != nil {
		return err
	}
	_, err := tx.Exec("INSERT INTO passwords(uid,hash,created_at,updated_at) VALUES(?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)", owner, pw.Hash)
	return err
}
