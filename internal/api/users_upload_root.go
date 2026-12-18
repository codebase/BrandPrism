package api

import (
	"errors"
	"io"
	"mime/multipart"
	"os"
	"path/filepath"

	"github.com/photoprism/photoprism/pkg/clean"
	"github.com/photoprism/photoprism/pkg/fs"
	"github.com/photoprism/photoprism/pkg/rnd"
	"github.com/photoprism/photoprism/pkg/txt"
)

var errUploadPath = errors.New("invalid upload path")

// uploadLeaf requires a single local component, without cleaning it into a different name.
func uploadLeaf(name string) bool {
	return name != "." && filepath.IsLocal(name) && filepath.Base(name) == name && clean.PortableName(name)
}

// openUploadDir pins one directory at a time. Even a relative symlink to another
// user or batch inside the same storage root is not an authorized upload directory.
func openUploadDir(parent *os.Root, name string, create bool) (*os.Root, error) {
	if !uploadLeaf(name) {
		return nil, errUploadPath
	}

	info, err := parent.Lstat(name)
	if create && errors.Is(err, os.ErrNotExist) {
		if err = parent.Mkdir(name, 0o700); err != nil && !errors.Is(err, os.ErrExist) {
			return nil, err
		}
		info, err = parent.Lstat(name)
	}
	if err != nil {
		return nil, err
	} else if info.Mode()&os.ModeSymlink != 0 {
		return nil, errUploadSymlink
	} else if !info.IsDir() {
		return nil, errUploadPath
	}

	child, err := parent.OpenRoot(name)
	if err != nil {
		return nil, err
	}
	opened, err := child.Stat(".")
	if err != nil || !os.SameFile(info, opened) {
		_ = child.Close()
		return nil, errUploadPath
	}
	return child, nil
}

// openUserUploads starts at the configured storage directory. Only POST may
// create a directory. Processing and discarding a batch are lookup-only.
func openUserUploads(storage, uid string, create bool) (*os.Root, error) {
	if !rnd.IsUID(uid, 0) || !filepath.IsAbs(storage) {
		return nil, errUploadPath
	}
	if create {
		if err := fs.MkdirAll(storage); err != nil {
			return nil, err
		}
	}
	root, err := os.OpenRoot(storage)
	if err != nil {
		return nil, err
	}
	for _, component := range []string{fs.UsersDir, uid, fs.UploadDir} {
		child, openErr := openUploadDir(root, component, create)
		_ = root.Close()
		if openErr != nil {
			return nil, openErr
		}
		root = child
	}
	return root, nil
}

// stagedUploadPath checks the pinned object before handing a pathname to
// the media reader or importer. Staging writes and cleanup use root-relative names.
func stagedUploadPath(root *os.Root, name string) (string, error) {
	if !filepath.IsLocal(name) || filepath.Clean(name) != name {
		return "", errUploadPath
	}
	entry, err := root.Lstat(name)
	if err != nil {
		return "", err
	}
	if name == "." && !entry.IsDir() || name != "." && !entry.Mode().IsRegular() {
		return "", errUploadPath
	}
	filename := filepath.Join(root.Name(), name)
	current, err := os.Lstat(filename)
	if err != nil || !os.SameFile(entry, current) {
		return "", errUploadPath
	}
	return filename, nil
}

// saveUpload writes a new inode in the pinned batch. Publish only after a
// complete copy and successful close, never truncating an existing link.
func saveUpload(root *os.Root, name string, file *multipart.FileHeader) error {
	if !uploadLeaf(name) {
		return errUploadPath
	}
	src, err := file.Open()
	if err != nil {
		return err
	}
	defer src.Close()

	return fs.ReplaceFile(root, name, fs.ModeFile, func(dst *os.File) error {
		if n, copyErr := io.Copy(dst, src); copyErr != nil {
			return copyErr
		} else if n != file.Size {
			return io.ErrUnexpectedEOF
		}
		return nil
	})
}

// uploadFolderError masks even a single relative component in a Root error.
// A component can include the batch token or session owner.
func uploadFolderError(err error) string {
	var pathErr *os.PathError
	if errors.As(err, &pathErr) {
		return txt.Masked + ": " + clean.Error(pathErr.Err)
	}
	return clean.Error(err)
}

// isEmptyUploadDir checks the pinned directory and the name we will unlink.
// Root.Remove then refuses a directory if a file was added in the meantime.
func isEmptyUploadDir(parent, root *os.Root, name string) bool {
	f, err := root.Open(".")
	if err != nil {
		return false
	}
	defer f.Close()
	if _, err = f.Readdirnames(1); !errors.Is(err, io.EOF) {
		return false
	}
	return sameUploadDir(parent, root, name)
}

// sameUploadDir rejects a stale batch handle if its name was replaced.
func sameUploadDir(parent, root *os.Root, name string) bool {
	if !uploadLeaf(name) {
		return false
	}
	opened, err := root.Stat(".")
	if err != nil {
		return false
	}
	entry, err := parent.Lstat(name)
	return err == nil && os.SameFile(opened, entry)
}
