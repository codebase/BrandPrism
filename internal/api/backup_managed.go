package api

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"gorm.io/gorm"

	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/pkg/clean"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// managedRevision omits storage keys, links, prompts, review notes and audit identities.
type managedRevision struct {
	AssetUID           string               `json:"asset_uid"`
	VersionUID         string               `json:"version_uid"`
	VersionNumber      int                  `json:"version_number"`
	SourceVersionUID   string               `json:"source_version_uid,omitempty"`
	Current            bool                 `json:"current"`
	Archived           bool                 `json:"archived"`
	AssetApprovalState entity.ApprovalState `json:"asset_approval_state"`
	OriginalName       string               `json:"original_name"`
	AssetType          entity.AssetType     `json:"type"`
	MimeType           string               `json:"mime_type"`
	CreatedAt          time.Time            `json:"created_at"`
	SizeBytes          int64                `json:"size_bytes"`
	SHA256             string               `json:"sha256"`
	Entry              string               `json:"entry"`
	AIGenerated        bool                 `json:"ai_generated,omitempty"`
	AIModel            string               `json:"ai_model,omitempty"`
}

type managedBackupFile struct {
	name     string
	size     int64
	checksum string
}

// managedEntry never places a user-supplied filename or internal storage key in a ZIP path.
func managedEntry(index int) string {
	return fmt.Sprintf("managed/files/%08d.bin", index)
}

// backupManaged takes a single ordered inventory including archived assets.
// Only copy referenced files, once per blob, after releasing the database cursor.
func backupManaged(ctx context.Context, z *zip.Writer, c *config.Config, db *gorm.DB, m *libraryManifest) error {
	var files []managedBackupFile
	var err error
	if m.BrandRecords == nil {
		files, err = backupManagedInventory(ctx, z, db, m)
	} else {
		// Resolve all relationships against the same database snapshot. Do not
		// hold the transaction while copying the immutable file payloads.
		err = db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			if e := backupBrandRecords(ctx, z, tx, m.BrandRecords); e != nil {
				return e
			}
			var e error
			files, e = backupManagedInventory(ctx, z, tx, m)
			if e == nil && m.ManagedAssets != m.BrandRecords.Assets {
				return errors.New("managed records changed during backup")
			}
			return e
		})
	}
	if err != nil || len(files) == 0 {
		return err
	}
	// The standard vault opener uses the running configuration and may create a missing directory.
	if c.StoragePath() != get.Config().StoragePath() {
		return errors.New("managed storage configuration changed")
	}
	if dir, e := os.Lstat(filepath.Join(c.StoragePath(), "managed-assets")); e != nil || !dir.IsDir() {
		return errors.New("managed storage unavailable")
	}
	root, err := assetRoot()
	if err != nil {
		return err
	}
	defer root.Close()
	buf := make([]byte, 128*1024)
	for i, file := range files {
		if err = ctx.Err(); err != nil {
			return err
		}
		if dir, e := root.Lstat(filepath.Dir(file.name)); e != nil || !dir.IsDir() {
			return errors.New("invalid managed asset directory")
		}
		before, e := root.Lstat(file.name)
		if e != nil || !before.Mode().IsRegular() || before.Size() != file.size {
			return errors.New("managed file unavailable or changed")
		}
		if err = backupFile(ctx, z, root, file.name, managedEntry(i+1), before, buf, file.checksum); err != nil {
			return err
		}
		m.ManagedFiles++
	}
	return nil
}

// backupManagedInventory streams the recovery map and keeps only distinct file references in memory.
// Overwrites can leave gaps in revision numbering. A missing current revision is always an error.
func backupManagedInventory(ctx context.Context, z *zip.Writer, db *gorm.DB, m *libraryManifest) ([]managedBackupFile, error) {
	columns := `a.asset_uid, v.version_uid, v.version_number, COALESCE(p.version_uid, ''),
            (a.version_uid = v.version_uid AND a.version = v.version_number),
            a.deleted_at IS NOT NULL, a.approval_state, v.file_name, v.asset_type,
            v.mime_type, v.created_at, v.file_size, v.file_hash, v.storage_path`
	if m.BrandRecords != nil {
		columns += ", COALESCE(v.ai_generated, 0), COALESCE(v.ai_model, '')"
	}
	rows, err := db.Unscoped().Table("assets AS a").
		Select(columns).
		Joins("LEFT JOIN asset_versions AS v ON v.asset_id = a.asset_uid AND v.version_number > 0 AND v.version_number <= a.version").
		Joins("LEFT JOIN asset_versions AS p ON p.asset_id = v.asset_id AND p.version_uid = v.source_version_id AND p.version_number < v.version_number").
		Where("a.version > 0").Order("a.id, v.version_number, v.id").Rows()
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	entry, err := z.Create("managed/manifest.jsonl")
	if err != nil {
		return nil, err
	}
	enc := json.NewEncoder(entry)
	var files []managedBackupFile
	seen := make(map[string]int)
	var previous string
	current := false
	for rows.Next() {
		if err = ctx.Err(); err != nil {
			return nil, err
		}
		var r managedRevision
		var key string
		dest := []any{&r.AssetUID, &r.VersionUID, &r.VersionNumber, &r.SourceVersionUID, &r.Current,
			&r.Archived, &r.AssetApprovalState, &r.OriginalName, &r.AssetType, &r.MimeType,
			&r.CreatedAt, &r.SizeBytes, &r.SHA256, &key}
		if m.BrandRecords != nil {
			dest = append(dest, &r.AIGenerated, &r.AIModel)
		}
		if err = rows.Scan(dest...); err != nil {
			return nil, err
		}
		name, e := assetPath(&entity.AssetVersion{AssetID: r.AssetUID, StoragePath: key})
		if e != nil || !rnd.IsUID(r.VersionUID, entity.AssetVersionUID) || r.SizeBytes <= 0 ||
			len(r.SHA256) != sha256.Size*2 || !clean.PortableName(r.OriginalName) ||
			strings.HasPrefix(r.OriginalName, ".") || strings.Contains(r.OriginalName, "/") ||
			strings.TrimSpace(r.OriginalName) == "" || len(r.OriginalName) > 255 {
			return nil, errors.New("invalid managed revision metadata")
		}
		if previous != r.AssetUID {
			if previous != "" && !current {
				return nil, errors.New("missing current managed revision")
			}
			previous, current = r.AssetUID, false
			m.ManagedAssets++
		}
		current = current || r.Current
		file := managedBackupFile{name, r.SizeBytes, r.SHA256}
		index, ok := seen[name]
		if !ok {
			files = append(files, file)
			index = len(files)
			seen[name] = index
		} else if file != files[index-1] {
			return nil, errors.New("inconsistent managed file metadata")
		}
		r.Entry = managedEntry(index)
		if err = enc.Encode(r); err != nil {
			return nil, err
		}
		m.ManagedVersions++
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	if previous != "" && !current {
		return nil, errors.New("missing current managed revision")
	}
	return files, nil
}
