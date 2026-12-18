package crop

import (
	"fmt"
	"os"
	"path/filepath"

	"github.com/photoprism/photoprism/pkg/clean"
	"github.com/photoprism/photoprism/pkg/fs"
)

// FromCache returns the crop file name if cached.
func FromCache(hash, area string, size Size, thumbPath string) (fileName string, err error) {
	fileName, err = FileName(hash, area, size.Width, size.Height, thumbPath)

	if err != nil {
		return fileName, err
	}

	if dir, openErr := openCacheDir(thumbPath, hash); openErr == nil {
		defer dir.Close()
		if info, statErr := dir.Lstat(filepath.Base(fileName)); statErr == nil && info.Mode().IsRegular() && info.Size() > 0 {
			return fileName, nil
		}
	}

	return fileName, fmt.Errorf("%s not found", logName(fileName))
}

// openCacheDir pins the existing hash directory beneath the thumbnail cache.
func openCacheDir(thumbPath, hash string) (*os.Root, error) {
	if thumbPath == "" || len(hash) != 40 || clean.Thumb(hash) != hash {
		return nil, os.ErrInvalid
	}
	root, err := os.OpenRoot(thumbPath)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	return root.OpenRoot(filepath.Join(hash[:1], hash[1:2], hash[2:3]))
}

// FileName returns the crop file name based on cache path, size, and area.
func FileName(hash, area string, width, height int, thumbPath string) (fileName string, err error) {
	if len(hash) != 40 || clean.Thumb(hash) != hash {
		return "", fmt.Errorf("crop: invalid file hash %s", clean.Log(hash))
	}
	if len(area) != 12 || clean.Hex(area) != area {
		return "", fmt.Errorf("crop: invalid crop area")
	}

	if len(thumbPath) < 1 {
		return "", fmt.Errorf("crop: cache path missing")
	}

	if width < 1 || height < 1 || width > 2048 || height > 2048 {
		return "", fmt.Errorf("crop: invalid size %dx%d", width, height)
	}

	fileName = filepath.Join(thumbPath, hash[0:1], hash[1:2], hash[2:3], fmt.Sprintf("%s_%dx%d_crop_%s%s", hash, width, height, area, fs.ExtJpeg))

	return fileName, nil
}
