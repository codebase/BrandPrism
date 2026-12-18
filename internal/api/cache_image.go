package api

import (
	"fmt"
	"mime"
	"net/http"
	"os"
	"path/filepath"

	"github.com/gin-gonic/gin"

	"github.com/photoprism/photoprism/pkg/fs"
	"github.com/photoprism/photoprism/pkg/http/header"
)

// openShareCache pins the share directory below the configured thumbnail cache.
// Invalidation and read-only requests must not create directories.
func openShareCache(base string, create bool) (*os.Root, error) {
	if create {
		if err := fs.MkdirAll(base); err != nil {
			return nil, err
		}
	}
	root, err := os.OpenRoot(base)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	if create {
		if err = root.Mkdir("share", fs.ModeDir); err != nil && !os.IsExist(err) {
			return nil, err
		}
	}
	info, err := root.Lstat("share")
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		return nil, os.ErrInvalid
	}
	cache, err := root.OpenRoot("share")
	if err != nil {
		return nil, err
	}
	if opened, e := cache.Stat("."); e != nil || !os.SameFile(info, opened) {
		_ = cache.Close()
		return nil, os.ErrInvalid
	}
	return cache, nil
}

// serveThumbnail confines both in-memory cache hits and freshly rendered paths
// to the configured cache. Never reopen the absolute name to serve a response.
func serveThumbnail(c *gin.Context, base, path, download string, immutable bool) bool {
	name, err := filepath.Rel(base, path)
	if err != nil || !filepath.IsLocal(name) {
		// Existing cache hits can be returned with the configured root's
		// symlinks resolved (e.g. /var and /private/var on macOS).
		resolved, resolveErr := fs.Resolve(base)
		if resolveErr != nil {
			return false
		}
		name, err = filepath.Rel(resolved, path)
		if err != nil || !filepath.IsLocal(name) {
			return false
		}
	}
	root, err := os.OpenRoot(base)
	if err != nil {
		return false
	}
	defer root.Close()
	return serveCacheImage(c, root, name, download, immutable)
}

func serveCacheImage(c *gin.Context, root *os.Root, name, download string, immutable bool) bool {
	before, err := root.Lstat(name)
	if err != nil || !before.Mode().IsRegular() || before.Size() == 0 {
		return false
	}
	file, err := root.Open(name)
	if err != nil {
		return false
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !os.SameFile(before, info) || !info.Mode().IsRegular() {
		return false
	}
	if immutable {
		AddImmutableCacheHeader(c)
	}
	if download != "" {
		disposition := mime.FormatMediaType("attachment", map[string]string{"filename": download})
		if disposition == "attachment; filename="+download {
			disposition = fmt.Sprintf("attachment; filename=%q", download)
		}
		c.Header(header.ContentDisposition, disposition)
	}
	http.ServeContent(c.Writer, c.Request, info.Name(), info.ModTime(), file)
	return true
}
