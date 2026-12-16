package commands

import (
	"errors"
	"os"
	"path/filepath"

	"github.com/photoprism/photoprism/internal/assetstore"
	"github.com/photoprism/photoprism/internal/config"
)

// validateManagedStorage checks the operator choice before the server starts.
// Keep credentials out of trees scanned for imports, previews and exports.
func validateManagedStorage(conf *config.Config) error {
	store, err := assetstore.Current()
	if err != nil {
		return errors.New("invalid managed storage configuration, check BRANDPRISM_ASSET_STORAGE and BRANDPRISM_S3_* settings and credential files")
	}
	if store.Binding() == "" {
		return nil
	}
	unsafe := errors.New("keep S3 credentials outside the library, originals, import and sidecar directories")
	for _, k := range []string{"BRANDPRISM_S3_ACCESS_KEY_ID_FILE", "BRANDPRISM_S3_SECRET_ACCESS_KEY_FILE", "BRANDPRISM_S3_SESSION_TOKEN_FILE"} {
		if os.Getenv(k) == "" {
			continue
		}
		secret, e := filepath.EvalSymlinks(os.Getenv(k))
		if e != nil {
			return unsafe
		}
		for _, name := range []string{conf.StoragePath(), conf.OriginalsPath(), conf.ImportPath(), conf.SidecarPath()} {
			if !filepath.IsAbs(name) {
				continue
			}
			root, e := filepath.EvalSymlinks(name)
			if errors.Is(e, os.ErrNotExist) {
				continue
			}
			if e != nil {
				return unsafe
			}
			rel, e := filepath.Rel(root, secret)
			if e == nil && (rel == "." || filepath.IsLocal(rel)) {
				return unsafe
			}
		}
	}
	return nil
}
