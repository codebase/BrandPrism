package fs

import (
	"crypto/rand"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"time"
)

// ReplaceFile publishes a single file in an already opened directory. The
// caller supplies the trusted directory and writes to a new, exclusive file.
// Existing links are never opened for writing and failed writes are discarded.
func ReplaceFile(root *os.Root, name string, perm os.FileMode, write func(*os.File) error) error {
	if root == nil || write == nil || !filepath.IsLocal(name) || name == "." || filepath.Base(name) != name {
		return os.ErrInvalid
	}
	if perm == 0 {
		perm = ModeFile
	}
	if info, err := root.Lstat(name); err == nil {
		if !info.Mode().IsRegular() || info.Mode().Perm()&0o222 == 0 {
			return os.ErrPermission
		}
		// Replacing private files must never broaden their permission bits.
		perm &= info.Mode().Perm()
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}

	temp := ".bp-" + rand.Text() + ExtTmp
	f, err := root.OpenFile(temp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, perm.Perm())
	if err != nil {
		return err
	}
	published := false
	defer func() {
		if !published {
			_ = f.Close()
			_ = root.Remove(temp)
		}
	}()
	if err = write(f); err != nil {
		return err
	}
	if err = f.Close(); err != nil {
		return err
	}
	if err = root.Rename(temp, name); err != nil {
		return err
	}
	published = true
	return nil
}

// WriteFile creates parent directories for a caller-selected path and replaces
// its final component. Use ReplaceFile with a trusted root for external names.
func WriteFile(fileName string, data []byte, perm os.FileMode) error {
	// Return error if no filename was provided.
	if fileName == "" {
		return errors.New("missing filename")
	}

	_, leaf := filepath.Split(fileName)
	if leaf == "" {
		return os.ErrInvalid
	}
	// Create storage directory if it does not exist yet.
	if dir := filepath.Dir(fileName); dir != "" && dir != "/" && dir != "." && dir != ".." && !PathExists(dir) {
		if err := MkdirAll(dir); err != nil {
			return err
		}
	}

	root, err := os.OpenRoot(filepath.Dir(fileName))
	if err != nil {
		return err
	}
	defer root.Close()
	return ReplaceFile(root, leaf, perm, func(f *os.File) error {
		_, err := f.Write(data)
		return err
	})
}

// WriteString overwrites a file with the specified string as content.
// If the path does not exist or the file cannot be written, an error is returned.
func WriteString(fileName string, s string) error {
	return WriteFile(fileName, []byte(s), ModeFile)
}

// WriteUnixTime overwrites a file with the current Unix timestamp as content.
// If the path does not exist or the file cannot be written, an error is returned.
func WriteUnixTime(fileName string) (unixTime int64, err error) {
	unixTime = time.Now().Unix()
	return unixTime, WriteString(fileName, strconv.FormatInt(unixTime, 10))
}

// WriteFileFromReader writes data from an io.Reader to a newly created file with the specified name.
// If the path does not exist or the file cannot be written, an error is returned.
func WriteFileFromReader(fileName string, reader io.Reader) (err error) {
	if fileName == "" {
		return errors.New("filename missing")
	} else if reader == nil {
		return errors.New("reader missing")
	}

	root, err := os.OpenRoot(filepath.Dir(fileName))
	if err != nil {
		return err
	}
	defer root.Close()
	_, leaf := filepath.Split(fileName)
	return ReplaceFile(root, leaf, ModeFile, func(f *os.File) error {
		buf := getCopyBuffer()
		defer putCopyBuffer(buf)
		_, err := io.CopyBuffer(f, reader, buf)
		return err
	})
}

// CacheFileFromReader writes data from an io.Reader to a file with the specified name if it does not exist.
// The data is written to a staged sibling and published once complete, so the name never holds a partial file.
// If the path does not exist or the file cannot be written, an error is returned.
func CacheFileFromReader(fileName string, reader io.Reader) (string, error) {
	switch {
	case FileExistsNotEmpty(fileName):
		return fileName, nil
	case fileName == "":
		return "", errors.New("filename missing")
	case reader == nil:
		return "", errors.New("reader missing")
	}

	file, err := OpenStageFile(fileName)

	if err != nil {
		return "", err
	}

	stagedName := file.Name()

	// Remove only the file this call created, on every way out including a panic.
	defer func() {
		_ = os.Remove(stagedName)
	}()

	buf := getCopyBuffer()
	defer putCopyBuffer(buf)

	_, err = io.CopyBuffer(file, reader, buf)

	if closeErr := file.Close(); closeErr != nil && err == nil {
		err = closeErr
	}

	if err != nil {
		return "", err
	}

	// A link fails when the name is taken, so a file published by a concurrent call is used.
	if err = PublishFile(stagedName, fileName, false); errors.Is(err, os.ErrExist) && FileExistsNotEmpty(fileName) {
		return fileName, nil
	} else if err != nil {
		return "", err
	}

	return fileName, nil
}
