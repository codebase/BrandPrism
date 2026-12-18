package server

import (
	"context"
	"io"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strings"

	"golang.org/x/net/webdav"

	"github.com/photoprism/photoprism/pkg/fs"
)

// webDAVMutationEntries bounds filesystem entries inspected before directory mutations.
const webDAVMutationEntries = 100000

// webDAVFileSystem applies the shared path policy to a native WebDAV mount.
type webDAVFileSystem struct {
	base webdav.Dir
	root string
}

// newWebDAVFileSystem returns the filesystem boundary for one configured mount.
func newWebDAVFileSystem(dir string) *webDAVFileSystem {
	if dir == "" {
		dir = "."
	}

	return &webDAVFileSystem{base: webdav.Dir(dir), root: dir}
}

// allowed checks logical path components without resolving operator-managed links.
func (d *webDAVFileSystem) allowed(name string) bool {
	policy := fs.ReservedPathPolicy{AllowIgnoreNames: true}
	cleaned := path.Clean("/" + name)
	for part := range strings.SplitSeq(cleaned, "/") {
		if strings.HasPrefix(strings.ToLower(part), webDAVStagePrefix) {
			return false
		}
	}
	return !policy.HasReservedComponent(cleaned)
}

// canWriteManagedFiles reports effective full photo authority for managed-file mutations.
func canWriteManagedFiles(ctx context.Context) bool {
	allowed, _ := ctx.Value(webDAVManagedWriteKey{}).(bool)
	return allowed
}

// managedFileName identifies file names requiring full photo authority to modify.
func managedFileName(name string) bool {
	return fs.FileType(name) == fs.SidecarYaml || fs.IsIgnoreFileName(name)
}

// managedFile recognizes logical YAML and ignore-file names, excluding directories.
func (d *webDAVFileSystem) managedFile(ctx context.Context, name string) bool {
	name = path.Clean("/" + name)

	if !managedFileName(name) {
		return false
	}

	info, err := d.base.Stat(ctx, name)
	return err != nil || !info.IsDir()
}

// Stat returns metadata only for visible paths.
func (d *webDAVFileSystem) Stat(ctx context.Context, name string) (os.FileInfo, error) {
	if !d.allowed(name) {
		return nil, os.ErrNotExist
	}
	return d.base.Stat(ctx, name)
}

// writePath resolves a logical name inside a pinned mount and protects operator links.
func (d *webDAVFileSystem) writePath(root *os.Root, name string) (string, error) {
	if !d.allowed(name) || strings.ContainsRune(name, 0) {
		return "", os.ErrPermission
	}
	cleaned := strings.TrimPrefix(path.Clean("/"+name), "/")
	if cleaned == "" {
		return "", os.ErrPermission
	}
	local, err := filepath.Localize(cleaned)
	if err != nil || !filepath.IsLocal(local) {
		return "", os.ErrPermission
	}
	var current string
	for part := range strings.SplitSeq(local, string(filepath.Separator)) {
		current = filepath.Join(current, part)
		info, statErr := root.Lstat(current)
		if os.IsNotExist(statErr) {
			break
		} else if statErr != nil {
			return "", statErr
		} else if !info.IsDir() && !info.Mode().IsRegular() {
			return "", os.ErrPermission
		}
	}
	return local, nil
}

// OpenFile preserves linked reads and confines writes to the configured mount.
func (d *webDAVFileSystem) OpenFile(ctx context.Context, name string, flag int, perm os.FileMode) (webdav.File, error) {
	if !d.allowed(name) {
		return nil, os.ErrNotExist
	}
	if flag&(os.O_WRONLY|os.O_RDWR|os.O_CREATE|os.O_TRUNC|os.O_APPEND) == 0 {
		f, err := d.base.OpenFile(ctx, name, flag, perm)
		if err != nil {
			return nil, err
		}
		return &webDAVFile{File: f, fs: d, name: name}, nil
	}
	if strings.Contains(name, "\\") || !canWriteManagedFiles(ctx) && d.managedFile(ctx, name) {
		return nil, os.ErrPermission
	}
	root, err := os.OpenRoot(d.root)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	local, err := d.writePath(root, name)
	if err != nil {
		return nil, err
	}
	if body, ok := ctx.Value(webDAVPutKey{}).(*webDAVPutBody); ok {
		return newWebDAVPut(root, local, perm, body)
	}
	// COPY removes an overwritten destination first. LOCK creates only a missing placeholder.
	if flag&os.O_CREATE != 0 {
		flag |= os.O_EXCL
	}
	f, err := root.OpenFile(local, flag, perm)
	if err != nil {
		return nil, err
	}
	return &webDAVFile{File: f, fs: d, name: name}, nil
}

// Mkdir creates an eligible collection beneath the mount.
func (d *webDAVFileSystem) Mkdir(ctx context.Context, name string, perm os.FileMode) error {
	if strings.Contains(name, "\\") {
		return os.ErrPermission
	}
	root, err := os.OpenRoot(d.root)
	if err != nil {
		return err
	}
	defer root.Close()
	local, err := d.writePath(root, name)
	if err != nil {
		return err
	}
	return root.Mkdir(local, perm)
}

// RemoveAll checks and removes a tree within the same pinned mount.
func (d *webDAVFileSystem) RemoveAll(ctx context.Context, name string) error {
	root, err := os.OpenRoot(d.root)
	if err != nil {
		return err
	}
	defer root.Close()
	local, err := d.writePath(root, name)
	if err != nil {
		return err
	}
	if err = d.checkTree(ctx, root, name, webDAVMutationEntries); err != nil {
		return err
	}
	return root.RemoveAll(local)
}

// Rename validates both trees before moving a file or collection.
func (d *webDAVFileSystem) Rename(ctx context.Context, oldName, newName string) error {
	if strings.Contains(newName, "\\") {
		return os.ErrPermission
	}
	root, err := os.OpenRoot(d.root)
	if err != nil {
		return err
	}
	defer root.Close()
	source, err := d.writePath(root, oldName)
	if err != nil {
		return err
	}
	target, err := d.writePath(root, newName)
	if err != nil {
		return err
	}
	if !canWriteManagedFiles(ctx) && managedFileName(path.Clean("/"+newName)) {
		info, err := root.Lstat(source)
		if err != nil {
			return err
		}
		if !info.IsDir() {
			return os.ErrPermission
		}
	}
	if err = d.checkTree(ctx, root, oldName, webDAVMutationEntries); err != nil {
		return err
	}
	if err = d.checkTree(ctx, root, newName, webDAVMutationEntries); err != nil {
		return err
	}
	return root.Rename(source, target)
}

// checkMutation validates the logical name and scans the tree before overwrite or removal.
func (d *webDAVFileSystem) checkMutation(ctx context.Context, name string, limit int) error {
	root, err := os.OpenRoot(d.root)
	if err != nil {
		return err
	}
	defer root.Close()
	if path.Clean("/"+name) != "/" {
		if _, err = d.writePath(root, name); err != nil {
			return err
		}
	}
	return d.checkTree(ctx, root, name, limit)
}

// checkTree inspects a mutation tree. A nil root selects the linked, visible COPY source view.
func (d *webDAVFileSystem) checkTree(ctx context.Context, root *os.Root, name string, limit int) error {
	if !d.allowed(name) {
		return os.ErrPermission
	}
	remaining := limit
	var visit func(string, int) error
	visit = func(logical string, depth int) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		remaining--
		if remaining < 0 || depth > 128 {
			return os.ErrPermission
		}
		if !d.allowed(logical) {
			if root == nil {
				return nil
			}
			return os.ErrPermission
		}

		var info os.FileInfo
		var err error
		local := filepath.FromSlash(strings.TrimPrefix(logical, "/"))
		if local == "" {
			local = "."
		}
		if root == nil {
			info, err = d.base.Stat(ctx, logical)
		} else {
			info, err = root.Lstat(local)
		}
		if os.IsNotExist(err) && depth == 0 && root != nil {
			return nil
		} else if err != nil {
			return err
		}
		if !info.IsDir() {
			if !info.Mode().IsRegular() || !canWriteManagedFiles(ctx) && managedFileName(logical) {
				return os.ErrPermission
			}
			return nil
		}

		var dir webdav.File
		if root == nil {
			dir, err = d.base.OpenFile(ctx, logical, os.O_RDONLY, 0)
		} else {
			dir, err = root.Open(local)
		}
		if err != nil {
			return err
		}
		defer dir.Close()
		for {
			entries, readErr := dir.Readdir(128)
			for _, entry := range entries {
				if err = visit(path.Join(logical, entry.Name()), depth+1); err != nil {
					return err
				}
			}
			if readErr == io.EOF {
				return nil
			}
			if readErr != nil {
				return readErr
			}
		}
	}
	return visit(path.Clean("/"+name), 0)
}

// preflight validates request paths before upstream COPY/MOVE can replace a destination.
func (d *webDAVFileSystem) preflight(r *http.Request, prefix string) int {
	name := strings.TrimPrefix(r.URL.Path, prefix)
	if !d.allowed(name) {
		return http.StatusNotFound
	}
	if WebDAVWriteMethod(r.Method) && r.Method != "MKCOL" && r.Method != "COPY" && !canWriteManagedFiles(r.Context()) && d.managedFile(r.Context(), name) {
		return http.StatusForbidden
	}
	switch r.Method {
	case "DELETE":
		if d.checkMutation(r.Context(), name, webDAVMutationEntries) != nil {
			return http.StatusForbidden
		}
	case "MOVE", "COPY":
		dest, err := url.Parse(r.Header.Get("Destination"))
		if err != nil || r.Header.Get("Destination") == "" {
			return http.StatusBadRequest
		}
		if dest.Host != "" && dest.Host != r.Host {
			return http.StatusBadGateway
		}
		if dest.Path != prefix && !strings.HasPrefix(dest.Path, prefix+"/") {
			return http.StatusNotFound
		}
		target := strings.TrimPrefix(dest.Path, prefix)
		if target == "" {
			return http.StatusBadGateway
		}
		if path.Clean("/"+target) == "/" {
			return http.StatusForbidden
		}
		if r.Method == "MOVE" {
			if path.Clean("/"+name) == "/" {
				return http.StatusForbidden
			}
			if _, err := d.base.Stat(r.Context(), name); err != nil {
				return http.StatusNotFound
			}
		}
		if !d.allowed(target) {
			return http.StatusForbidden
		}
		if !canWriteManagedFiles(r.Context()) {
			info, err := d.base.Stat(r.Context(), name)
			if err != nil {
				return http.StatusNotFound
			}
			if !info.IsDir() && (managedFileName(path.Clean("/"+target)) || d.managedFile(r.Context(), target)) {
				return http.StatusForbidden
			}
			if r.Method == "COPY" && r.Header.Get("Depth") != "0" && info.IsDir() && d.checkTree(r.Context(), nil, name, webDAVMutationEntries) != nil {
				return http.StatusForbidden
			}
		}

		if r.Method == "MOVE" && d.checkMutation(r.Context(), name, webDAVMutationEntries) != nil {
			return http.StatusForbidden
		}
		if r.Header.Get("Overwrite") != "F" && d.checkMutation(r.Context(), target, webDAVMutationEntries) != nil {
			return http.StatusForbidden
		}
	}
	return http.StatusOK
}

// webDAVFile filters reserved directory entries while retaining ordinary file operations.
type webDAVFile struct {
	webdav.File
	fs   *webDAVFileSystem
	name string
}

// Readdir returns only visible entries and preserves count and EOF semantics.
func (f *webDAVFile) Readdir(count int) ([]os.FileInfo, error) {
	result := make([]os.FileInfo, 0)
	for {
		batch := 128
		if count > 0 && count-len(result) < batch {
			batch = count - len(result)
		}
		entries, err := f.File.Readdir(batch)
		for _, entry := range entries {
			if f.fs.allowed(path.Join(f.name, entry.Name())) {
				result = append(result, entry)
			}
		}
		if count > 0 && len(result) >= count {
			return result, nil
		}
		if err == io.EOF {
			if count <= 0 || len(result) > 0 {
				return result, nil
			}
			return result, io.EOF
		}
		if err != nil {
			return result, err
		}
	}
}
