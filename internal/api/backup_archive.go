package api

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash"
	"io"
	iofs "io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode"

	"gopkg.in/yaml.v2"
	"gorm.io/gorm"

	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/fs"
)

type libraryManifest struct {
	Format          string             `json:"format"`
	Created         time.Time          `json:"created"`
	Originals       int                `json:"originals"`
	Sidecars        int                `json:"sidecars"`
	Photos          int                `json:"photos"`
	Albums          int                `json:"albums"`
	ManagedAssets   int                `json:"managed_assets"`
	ManagedVersions int                `json:"managed_versions"`
	ManagedFiles    int                `json:"managed_files"`
	BrandRecords    *brandRecordCounts `json:"brand_records,omitempty"`
	Skipped         int                `json:"skipped"`
	Restore         string             `json:"restore"`
}

// writeLibraryBackup exports portable media and metadata without copying the live database.
func writeLibraryBackup(ctx context.Context, c *config.Config, w io.Writer, includeBrandRecords bool) (err error) {
	if err = ctx.Err(); err != nil {
		return err
	}

	z := zip.NewWriter(w)
	defer func() { err = errors.Join(err, z.Close()) }()
	m := libraryManifest{
		Format: "BrandPrism library v1", Created: time.Now().UTC(),
		Restore: "Extract to a clean directory. Copy originals and sidecar into their configured locations, reindex the library, then restore albums from the albums directory. Use photos.jsonl as a separate metadata reference. Use managed/manifest.jsonl to locate retained versions, including archived assets. From the public BrandPrism checkout, run node scripts/brandprism-verify.mjs on the extracted directory to verify managed files and relationships. Treat original_name as untrusted metadata. Choose a safe new filename and re-upload a private copy for review. Restored versions can share one entry. This export cannot restore the database, accounts, settings, approvals, audit history, links, overwritten versions or untracked files. Hidden and unsupported files in originals are excluded. Skipped counts excluded entries and subtrees.",
	}
	if includeBrandRecords {
		m.BrandRecords = &brandRecordCounts{Schema: 1}
		m.Restore += " Use managed/brands.jsonl, managed/campaigns.jsonl and managed/assets.jsonl as private reference records. Match the current version by version_uid. Review rights and remap identifiers before reassigning assets. Keep restored kits and briefs private until explicitly shared."
	}
	originals, sidecar := c.OriginalsPath(), c.SidecarPath()
	exclude := []string{c.ConfigPath(), c.KeysPath(), c.CachePath(), c.BackupBasePath(), c.OptionsYaml()}
	for _, key := range []string{"BRANDPRISM_S3_ACCESS_KEY_ID_FILE", "BRANDPRISM_S3_SECRET_ACCESS_KEY_FILE", "BRANDPRISM_S3_SESSION_TOKEN_FILE"} {
		if name := os.Getenv(key); filepath.IsAbs(name) {
			exclude = append(exclude, filepath.Clean(name))
			if resolved, e := filepath.EvalSymlinks(name); e == nil {
				exclude = append(exclude, resolved)
			}
		}
	}
	excludeOriginals := append(exclude, c.StoragePath())
	if filepath.IsAbs(sidecar) && sidecar != originals {
		excludeOriginals = append(excludeOriginals, sidecar)
	}
	if err = backupTree(ctx, z, "originals", originals, excludeOriginals, &m); err != nil {
		return err
	}
	// Relative sidecars live alongside the originals, never relative to the process.
	if filepath.IsAbs(sidecar) && sidecar != originals {
		if _, statErr := os.Lstat(sidecar); !errors.Is(statErr, os.ErrNotExist) {
			if err = backupTree(ctx, z, "sidecar", sidecar, append(exclude, originals), &m); err != nil {
				return err
			}
		}
	}
	if db := c.DbIfConnected(); db != nil {
		if err = backupMetadata(ctx, z, db.WithContext(ctx), &m); err != nil {
			return err
		}
		if err = backupManaged(ctx, z, c, db.WithContext(ctx), &m); err != nil {
			return err
		}
	} else if includeBrandRecords {
		return errors.New("brand records unavailable")
	} else if _, statErr := os.Lstat(filepath.Join(c.StoragePath(), "managed-assets")); hasObjectStorage() || !errors.Is(statErr, os.ErrNotExist) {
		// Managed files cannot be identified safely without the revision index.
		return errors.New("managed file index unavailable")
	}
	if err = ctx.Err(); err != nil {
		return err
	}
	entry, err := z.Create("manifest.json")
	if err != nil {
		return err
	}
	return json.NewEncoder(entry).Encode(m)
}

// backupEntryAllowed validates a relative ZIP path before using it on any platform.
func backupEntryAllowed(name string) bool {
	if !iofs.ValidPath(name) || fs.HasReservedComponent(name) || strings.ContainsAny(name, "\\:") || strings.IndexFunc(name, unicode.IsControl) >= 0 {
		return false
	}
	for part := range strings.SplitSeq(name, "/") {
		if strings.HasPrefix(part, ".") || strings.HasSuffix(part, ".") || strings.HasSuffix(part, " ") {
			return false
		}
	}
	return true
}

// backupTree walks regular media files without following links or traversing private storage.
func backupTree(ctx context.Context, z *zip.Writer, prefix, dir string, exclude []string, m *libraryManifest) error {
	info, err := os.Lstat(dir)
	if err != nil {
		return err
	}
	if !filepath.IsAbs(dir) || !info.IsDir() || filepath.Dir(dir) == dir {
		return errors.New("invalid library backup directory")
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return err
	}
	defer root.Close()
	buf := make([]byte, 128*1024)
	return iofs.WalkDir(root.FS(), ".", func(name string, d iofs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		full := filepath.Join(dir, filepath.FromSlash(name))
		blocked := name != "." && !backupEntryAllowed(name)
		for _, path := range exclude {
			if full == path {
				blocked = true
			}
		}
		if blocked {
			m.Skipped++
			if d.IsDir() {
				return iofs.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			return nil
		}
		if !d.Type().IsRegular() || !backupMediaName(d.Name(), prefix == "sidecar") {
			m.Skipped++
			return nil
		}
		before, err := d.Info()
		if err != nil {
			return err
		}
		if err = backupFile(ctx, z, root, name, prefix+"/"+name, before, buf, ""); err != nil {
			return err
		}
		if prefix == "originals" {
			m.Originals++
		} else {
			m.Sidecars++
		}
		return nil
	})
}

// backupFile streams one regular file. Managed uploads have a known SHA-256 to check as we copy.
func backupFile(ctx context.Context, z *zip.Writer, root *os.Root, name, entry string, before os.FileInfo, buf []byte, checksum string) error {
	f, err := root.Open(name)
	if err != nil {
		return err
	}
	defer f.Close()
	current, err := f.Stat()
	if err != nil || !current.Mode().IsRegular() || !os.SameFile(before, current) {
		return errors.New("library file changed before backup")
	}
	header := zip.FileHeader{Name: entry, Method: zip.Store, Modified: current.ModTime()}
	header.SetMode(fs.ModeBackupFile)
	out, err := z.CreateHeader(&header)
	if err != nil {
		return err
	}
	var digest hash.Hash
	if checksum != "" {
		digest = sha256.New()
		out = io.MultiWriter(out, digest)
	}
	remaining := current.Size()
	for remaining > 0 {
		if err = ctx.Err(); err != nil {
			return err
		}
		n := min(remaining, int64(len(buf)))
		if _, err = io.ReadFull(f, buf[:n]); err != nil {
			return err
		}
		if _, err = out.Write(buf[:n]); err != nil {
			return err
		}
		remaining -= n
	}
	after, err := f.Stat()
	if err != nil || after.Size() != current.Size() || !after.ModTime().Equal(current.ModTime()) {
		return errors.New("library file changed during backup")
	}
	if digest != nil && !strings.EqualFold(hex.EncodeToString(digest.Sum(nil)), checksum) {
		return errors.New("managed file checksum mismatch")
	}
	return nil
}

// backupMediaName accepts supported media and keeps general-purpose text formats out of originals.
func backupMediaName(name string, sidecar bool) bool {
	switch fs.FileType(name) {
	case fs.TypeUnknown:
		switch strings.ToLower(filepath.Ext(name)) {
		case ".wav", ".mp3", ".flac", ".m4a", ".woff", ".woff2", ".otf", ".ttf", ".indd", ".sketch", ".fig":
			return true
		}
		return false
	case fs.SidecarYaml, fs.SidecarJson, fs.SidecarXml, fs.SidecarText, fs.SidecarInfo, fs.SidecarMarkdown:
		switch strings.ToLower(strings.TrimSuffix(name, filepath.Ext(name))) {
		case "settings", "options", "config", "defaults", "credentials", "secrets", "keys", "environment", "env":
			return false
		}
		return sidecar
	}
	return true
}

// backupMetadata exports album membership as native YAML and a portable reference for the current index.
func backupMetadata(ctx context.Context, z *zip.Writer, db *gorm.DB, m *libraryManifest) error {
	var albums []entity.Album
	result := db.Preload("Photos").FindInBatches(&albums, 100, func(_ *gorm.DB, _ int) error {
		for i := range albums {
			if err := ctx.Err(); err != nil {
				return err
			}
			a := &albums[i]
			_, relative, err := a.YamlFileName("albums")
			if err != nil {
				return err
			}
			relative = filepath.ToSlash(relative)
			if !backupEntryAllowed(relative) {
				return errors.New("invalid album backup path")
			}
			entry, err := z.Create("albums/" + relative)
			if err != nil {
				return err
			}
			data, err := yaml.Marshal(a)
			if err != nil {
				return err
			}
			if _, err = entry.Write(data); err != nil {
				return err
			}
			m.Albums++
		}
		return nil
	})
	if result.Error != nil {
		return fmt.Errorf("export albums: %w", result.Error)
	}
	entry, err := z.Create("photos.jsonl")
	if err != nil {
		return err
	}
	enc := json.NewEncoder(entry)
	var photos []entity.Photo
	return db.Preload("Details").Preload("Labels.Label").FindInBatches(&photos, 250, func(_ *gorm.DB, _ int) error {
		for i := range photos {
			if err := ctx.Err(); err != nil {
				return err
			}
			p := &photos[i]
			var labels []string
			for _, link := range p.Labels {
				if link.Label != nil {
					labels = append(labels, link.Label.LabelName)
				}
			}
			if err := enc.Encode(struct {
				UID, Path, Name, Title, Caption string
				Favorite, Private               bool
				Labels                          []string
				Details                         *entity.Details
			}{p.PhotoUID, p.PhotoPath, p.PhotoName, p.PhotoTitle, p.PhotoCaption, p.PhotoFavorite, p.PhotoPrivate, labels, p.Details}); err != nil {
				return err
			}
			m.Photos++
		}
		return nil
	}).Error
}
