package fs

import (
	"archive/zip"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// ErrArchiveSymlink identifies an unsupported symbolic-link archive entry.
var ErrArchiveSymlink = errors.New("archive symlinks are not supported")

// MaxUnzipEntries caps the number of entries extracted by Unzip. It may be tuned via config/env later.
var MaxUnzipEntries = 100000

// Zip compresses one or many files into a single zip archive file.
func Zip(zipName string, files []string, compress bool) (err error) {
	// Create zip file directory if it does not yet exist.
	if zipDir := filepath.Dir(zipName); zipDir != "" && zipDir != "." {
		err = os.MkdirAll(zipDir, ModeDir)

		if err != nil {
			return err
		}
	}

	var newZipFile *os.File

	if newZipFile, err = os.Create(zipName); err != nil { //nolint:gosec // zipName provided by caller
		return err
	}

	defer func() {
		err = errors.Join(err, newZipFile.Close())
	}()

	zipWriter := zip.NewWriter(newZipFile)
	defer func() {
		err = errors.Join(err, zipWriter.Close())
	}()

	// Add files to zip archive.
	for _, fileName := range files {
		if err = ZipFile(zipWriter, fileName, "", compress); err != nil {
			return err
		}
	}

	return nil
}

// ZipFile adds a file to a zip archive, optionally with an alias and compression.
func ZipFile(zipWriter *zip.Writer, fileName, fileAlias string, compress bool) (err error) {
	// Open file.
	fileToZip, err := os.Open(fileName) //nolint:gosec // fileName provided by caller

	if err != nil {
		return err
	}

	// Close file when done.
	defer func() {
		err = errors.Join(err, fileToZip.Close())
	}()

	// Get file information.
	info, err := fileToZip.Stat()
	if err != nil {
		return err
	}

	// Create file info header.
	header, err := zip.FileInfoHeader(info)
	if err != nil {
		return err
	}

	// Set filename alias, if any.
	if fileAlias != "" {
		header.Name = fileAlias
	}

	// Set method to deflate to enable compression,
	// see http://golang.org/pkg/archive/zip/#pkg-constants
	if compress {
		header.Method = zip.Deflate
	} else {
		header.Method = zip.Store
	}

	// Write file info header.
	writer, err := zipWriter.CreateHeader(header)
	if err != nil {
		return err
	}

	// Copy file to zip.
	_, err = io.Copy(writer, fileToZip)

	// Return error, if any.
	return err
}

// Unzip extracts the contents of a zip file to the target directory, and optional filters select entries.
// A negative total size limit is unlimited and 0 leaves no budget. Each file must leave at least one byte
// of the budget, and once one does not fit, no later file entry is extracted.
func Unzip(zipName, dir string, fileSizeLimit, totalSizeLimit int64, filters ...func(string, bool) bool) (files []string, skipped []string, err error) {
	archive, err := zip.OpenReader(zipName)
	if archive != nil {
		defer func() { err = errors.Join(err, archive.Close()) }()
	}
	if err != nil {
		return nil, nil, err
	}

	if err = MkdirAll(dir); err != nil {
		return nil, nil, err
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, nil, err
	}
	defer func() { err = errors.Join(err, root.Close()) }()

	return unzipReader(&archive.Reader, root, dir, fileSizeLimit, totalSizeLimit, filters)
}

// UnzipRoot opens an archive and extracts entries relative to the same caller-owned root.
// Extracted paths are root-relative and skipped names retain the archive spelling.
func UnzipRoot(root *os.Root, name string, fileSizeLimit, totalSizeLimit int64, filters ...func(string, bool) bool) (files []string, skipped []string, err error) {
	if root == nil || !filepath.IsLocal(name) || filepath.Clean(name) != name || name == "." || HasReservedComponent(name) {
		return nil, nil, errors.New("invalid archive path")
	}
	if err = checkZipPath(root, name); err != nil {
		return nil, nil, err
	}

	archive, err := root.Open(name)
	if err != nil {
		return nil, nil, err
	}
	defer func() { err = errors.Join(err, archive.Close()) }()
	info, err := archive.Stat()
	if err != nil {
		return nil, nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, nil, errors.New("expected a regular archive file")
	}

	reader, err := zip.NewReader(archive, info.Size())
	if err != nil {
		return nil, nil, err
	}
	return unzipReader(reader, root, "", fileSizeLimit, totalSizeLimit, filters)
}

// unzipReader applies shared entry filters and size budgets within one pinned directory.
func unzipReader(zipReader *zip.Reader, root *os.Root, dir string, fileSizeLimit, totalSizeLimit int64, filters []func(string, bool) bool) (files []string, skipped []string, err error) {
	entryLimit := MaxUnzipEntries

	for i, zipFile := range zipReader.File {
		if entryLimit > 0 && i >= entryLimit {
			return files, skipped, fmt.Errorf("zip entry limit exceeded (%d)", entryLimit)
		}

		// Skip metadata folders and entries outside the archive name policy.
		skipEntry := strings.HasPrefix(zipFile.Name, "__") || strings.Contains(zipFile.Name, "..") || HasReservedComponent(zipFile.Name) || zipFile.Mode()&os.ModeSymlink != 0

		for _, filter := range filters {
			if filter != nil && !filter(zipFile.Name, zipFile.FileInfo().IsDir()) {
				skipEntry = true
				break
			}
		}

		if !skipEntry && fileSizeLimit > 0 {
			if zipFile.UncompressedSize64 > uint64(math.MaxInt64) {
				skipEntry = true
			} else if int64(zipFile.UncompressedSize64) > fileSizeLimit { //nolint:gosec // bounded by MaxInt64 check above
				skipEntry = true
			}
		}

		if skipEntry {
			skipped = append(skipped, zipFile.Name)
			continue
		}

		if zipFile.UncompressedSize64 > uint64(math.MaxInt64) {
			skipped = append(skipped, zipFile.Name)
			continue
		}

		writeLimit := fileSizeLimit

		if totalSizeLimit >= 0 && !zipFile.FileInfo().IsDir() {
			if int64(zipFile.UncompressedSize64) >= totalSizeLimit { //nolint:gosec // safe: capped by check above
				skipped = append(skipped, zipFile.Name)
				totalSizeLimit = 0
				continue
			}

			if writeLimit <= 0 || writeLimit > totalSizeLimit-1 {
				writeLimit = totalSizeLimit - 1
			}
		}

		fileName, written, unzipErr := unzipEntry(root, zipFile, dir, writeLimit)

		if errors.Is(unzipErr, ErrReservedPath) || errors.Is(unzipErr, ErrArchiveSymlink) {
			skipped = append(skipped, zipFile.Name)
			continue
		}

		if unzipErr != nil {
			return files, skipped, unzipErr
		}

		if totalSizeLimit > 0 {
			totalSizeLimit -= written
		}

		files = append(files, fileName)
	}

	return files, skipped, nil
}

// UnzipFile writes a file from a zip archive to the target destination.
func UnzipFile(f *zip.File, dir string) (fileName string, err error) {
	return unzipFileWithLimit(f, dir, 0)
}

// unzipFileWithLimit writes a file from a zip archive to the target destination while applying a size limit.
func unzipFileWithLimit(f *zip.File, dir string, fileSizeLimit int64) (fileName string, err error) {
	fileName, _, err = unzipEntry(nil, f, dir, fileSizeLimit)
	return fileName, err
}

// checkZipPath refuses links and special files at any existing component below root.
// Root methods confine subsequent filesystem operations even if a directory is replaced.
func checkZipPath(root *os.Root, name string) error {
	var current string
	for part := range strings.SplitSeq(name, string(filepath.Separator)) {
		current = filepath.Join(current, part)
		info, err := root.Lstat(current)
		if os.IsNotExist(err) {
			return nil
		} else if err != nil {
			return err
		} else if info.Mode()&os.ModeSymlink != 0 {
			return ErrArchiveSymlink
		} else if !info.IsDir() && !info.Mode().IsRegular() {
			return errors.New("unsupported archive path")
		}
	}
	return nil
}

// unzipEntry validates an entry and publishes only a complete file within root.
// A single-entry caller supplies a nil root to open dir after checking the entry.
func unzipEntry(root *os.Root, f *zip.File, dir string, limit int64) (fileName string, written int64, err error) {
	// Normalize legacy Windows separators before checking ZIP slash paths.
	name := strings.ReplaceAll(f.Name, "\\", "/")
	if HasReservedComponent(name) {
		return "", 0, ErrReservedPath
	} else if f.Mode()&os.ModeSymlink != 0 {
		return "", 0, ErrArchiveSymlink
	} else if path.IsAbs(name) || strings.Contains(name, "..") || strings.ContainsRune(name, '\x00') {
		return "", 0, errors.New("invalid archive entry path")
	}

	local, err := SafeJoin(".", filepath.FromSlash(path.Clean(name)))
	if err != nil {
		return "", 0, err
	}
	if !filepath.IsLocal(local) || local == "." {
		return "", 0, errors.New("invalid archive entry path")
	}

	if root == nil {
		if err = MkdirAll(dir); err != nil {
			return "", 0, err
		}
		root, err = os.OpenRoot(dir)
		if err != nil {
			return "", 0, err
		}
		defer func() { err = errors.Join(err, root.Close()) }()
	}

	if err = checkZipPath(root, local); err != nil {
		return "", 0, err
	}

	fileName = filepath.Join(dir, local)
	if f.FileInfo().IsDir() {
		return fileName, 0, root.MkdirAll(local, ModeDir)
	}

	destination := root
	if parent := filepath.Dir(local); parent != "." {
		if err = root.MkdirAll(parent, ModeDir); err != nil {
			return fileName, 0, err
		}
		destination, err = root.OpenRoot(parent)
		if err != nil {
			return fileName, 0, err
		}
		defer func() { err = errors.Join(err, destination.Close()) }()
	}

	err = ReplaceFile(destination, filepath.Base(local), ModeFile, func(fd *os.File) error {
		var copyErr error
		written, copyErr = copyZipEntry(fd, f, limit)
		return copyErr
	})
	return fileName, written, err
}

// copyZipEntry streams a bounded entry and checks its declared size and checksum.
func copyZipEntry(fd *os.File, f *zip.File, limit int64) (written int64, err error) {
	rc, err := f.Open()
	if err != nil {
		return 0, err
	}
	defer func() { err = errors.Join(err, rc.Close()) }()

	capped := limit > 0

	if !capped {
		switch {
		case f.UncompressedSize64 == 0:
			limit = math.MaxInt64
		case f.UncompressedSize64 > uint64(math.MaxInt64):
			return 0, fmt.Errorf("zip entry too large")
		default:
			limit = int64(f.UncompressedSize64) //nolint:gosec // safe: capped above
			capped = true
		}
	}

	written, copyErr := io.CopyN(fd, rc, limit)

	if copyErr != nil && !errors.Is(copyErr, io.EOF) {
		return written, copyErr
	}

	// Read past the limit to detect remaining data and to let the archive reader verify the entry.
	if capped && written >= limit {
		var b [1]byte

		if n, extraErr := rc.Read(b[:]); n > 0 || extraErr == nil {
			return written, fmt.Errorf("zip entry exceeds limit")
		} else if !errors.Is(extraErr, io.EOF) {
			return written, extraErr
		}
	}

	return written, nil
}
