package security

import (
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/photoprism/photoprism/pkg/fs"
)

// overlayBlockedFileNames lists sensitive file base names that must never be
// served by the web overlay, even when present under /storage/web.
var overlayBlockedFileNames = map[string]struct{}{
	"id_ed25519":     {},
	"id_ed25519.pub": {},
	"id_rsa":         {},
	"id_rsa.pub":     {},
	"config.toml":    {},
	"config.yaml":    {},
	"config.yml":     {},
	"defaults.yaml":  {},
	"defaults.yml":   {},
	"options.yaml":   {},
	"options.yml":    {},
	"hub.yml":        {},
	"hub.yaml":       {},
	"auth.json":      {},
	"join_token":     {},
	"client_secret":  {},
}

// overlayBlockedFileExt lists sensitive file extensions that must never be
// served by the web overlay, even when present under /storage/web.
var overlayBlockedFileExt = map[string]struct{}{
	".key":  {},
	".rsa":  {},
	".jwk":  {},
	".pem":  {},
	".sql":  {},
	".toml": {},
}

// overlayBlockedFileSuffixes lists sensitive multi-part file extensions that must
// never be served by the web overlay.
var overlayBlockedFileSuffixes = []string{
	".sql.gz",
}

// overlayBlockedPathPrefixes lists sensitive slash paths rooted under the
// overlay tree that must always be denied (path-prefix match).
var overlayBlockedPathPrefixes = []string{
	"node/secrets",
	"config/portal",
	"config/certificates",
}

// OverlayHasAmbiguousPath returns true when a request path is unsafe due to
// ambiguity, traversal indicators, hidden/special segments, or encoded probes.
func OverlayHasAmbiguousPath(requestPath, escapedPath string) bool {
	if requestPath == "" {
		return true
	}

	if strings.Contains(requestPath, "\\") || strings.Contains(requestPath, "//") {
		return true
	}

	if strings.Contains(requestPath, "/./") || strings.Contains(requestPath, "/../") ||
		strings.HasSuffix(requestPath, "/.") || strings.HasSuffix(requestPath, "/..") {
		return true
	}

	cleanPath := path.Clean(requestPath)
	if cleanPath == "." {
		return true
	} else if !strings.HasPrefix(cleanPath, "/") {
		cleanPath = "/" + cleanPath
	}

	// Allow only trailing slash normalization; reject all other material changes.
	if requestPath != cleanPath && requestPath != cleanPath+"/" {
		return true
	}

	if relPath := strings.Trim(cleanPath, "/"); relPath != "" {
		for segment := range strings.SplitSeq(relPath, "/") {
			if segment == "" || segment == "." || segment == ".." || fs.FileNameSystem(segment) {
				return true
			}
		}
	}

	lowerEscaped := strings.ToLower(escapedPath)
	return strings.Contains(lowerEscaped, "%2e") || strings.Contains(lowerEscaped, "%2f") || strings.Contains(lowerEscaped, "%5c")
}

// OverlayRelativePath maps a request path to an overlay-relative path while
// enforcing the configured base path scope.
func OverlayRelativePath(requestPath, webBase string) (string, bool) {
	if requestPath == "" {
		return "", false
	}

	absPath := strings.Trim(strings.ReplaceAll(requestPath, "\\", "/"), "/")

	switch {
	case webBase != "" && absPath == webBase:
		// Request targets the base path itself (e.g. "/i/acme"), so map it to index.
		return "", true
	case webBase != "" && strings.HasPrefix(absPath, webBase+"/"):
		// Request is under the configured base path; strip the prefix for web storage lookup.
		return strings.TrimPrefix(absPath, webBase+"/"), true
	case webBase != "":
		// Ignore requests outside the configured base path when a base path is enforced.
		return "", false
	default:
		return absPath, true
	}
}

// OverlayPathBlocked returns true when an overlay path targets hidden/special
// path segments or files and directories blocked by denylist rules.
func OverlayPathBlocked(webPath string) bool {
	relPath := strings.Trim(strings.ReplaceAll(webPath, "\\", "/"), "/")
	if relPath == "" {
		return false
	}

	segments := strings.SplitSeq(relPath, "/")

	for segment := range segments {
		if segment == "" || fs.FileNameSystem(segment) {
			return true
		}
	}

	lowerPath := strings.ToLower(relPath)
	lowerBase := path.Base(lowerPath)

	// Block requests for sensitive file names like "auth.json".
	if _, blocked := overlayBlockedFileNames[lowerBase]; blocked {
		return true
	}

	// Block file extensions commonly used for private keys or backups.
	if _, blocked := overlayBlockedFileExt[path.Ext(lowerBase)]; blocked {
		return true
	}

	// Block multi-part extensions such as ".sql.gz", which path.Ext reports as ".gz".
	for _, suffix := range overlayBlockedFileSuffixes {
		if strings.HasSuffix(lowerBase, suffix) {
			return true
		}
	}

	// Additionally check for sensitive path prefixes that should not be served.
	for _, prefix := range overlayBlockedPathPrefixes {
		if lowerPath == prefix || strings.HasPrefix(lowerPath, prefix+"/") {
			return true
		}
	}

	return false
}

// OverlayResolveFile reports the canonical name of a public overlay file.
// Servers must use OverlayOpenFile so a request never reopens a pathname.
func OverlayResolveFile(webDir, webPath string) (string, bool) {
	file, _ := OverlayOpenFile(webDir, webPath)
	if file == nil {
		return "", false
	}
	defer file.Close()
	return file.Name(), true
}

// OverlayOpenFile opens a regular public file inside the configured overlay.
// Check the resolved name too so a public alias cannot expose a blocked file.
func OverlayOpenFile(webDir, webPath string) (*os.File, os.FileInfo) {
	name, err := filepath.Localize(webPath)
	if err != nil || name == "." || strings.ContainsAny(webPath, "\\:") || OverlayPathBlocked(webPath) {
		return nil, nil
	}
	base, err := fs.Resolve(webDir)
	if err != nil {
		return nil, nil
	}
	root, err := os.OpenRoot(base)
	if err != nil {
		return nil, nil
	}
	defer root.Close()
	before, err := root.Stat(name)
	if err != nil || !before.Mode().IsRegular() {
		return nil, nil
	}
	resolved, err := fs.Resolve(filepath.Join(base, name))
	if err != nil {
		return nil, nil
	}
	rel, err := filepath.Rel(base, resolved)
	if err != nil || !filepath.IsLocal(rel) || OverlayPathBlocked(filepath.ToSlash(rel)) {
		return nil, nil
	}
	file, err := root.Open(rel)
	if err != nil {
		return nil, nil
	}
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() || !os.SameFile(before, info) {
		_ = file.Close()
		return nil, nil
	}
	return file, info
}
