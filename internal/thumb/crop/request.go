package crop

import (
	"fmt"
	"image"
	"io"
	"os"
	"path/filepath"

	"github.com/photoprism/photoprism/internal/thumb"
	"github.com/photoprism/photoprism/pkg/fs"
)

// FromRequest renders a crop from a cached rendition in the same pinned directory.
func FromRequest(hash, area string, size Size, thumbPath string) (string, error) {
	cropName, err := FileName(hash, area, size.Width, size.Height, thumbPath)
	if err != nil {
		return "", err
	}
	dir, err := openCacheDir(thumbPath, hash)
	if err != nil {
		return "", err
	}
	defer dir.Close()

	leaf := filepath.Base(cropName)
	if info, statErr := dir.Lstat(leaf); statErr == nil {
		if !info.Mode().IsRegular() {
			return "", os.ErrInvalid
		}
		if info.Size() > 0 {
			return cropName, nil
		}
	} else if !os.IsNotExist(statErr) {
		return "", statErr
	}

	a := AreaFromString(area)
	if a.W <= 0 || a.H <= 0 {
		return "", os.ErrInvalid
	}
	file, section, err := openCachedRendition(dir, hash, a.FileWidth(size))
	if err != nil {
		return "", err
	}
	defer file.Close()
	img, _, err := fs.DecodeImageSection(section)
	if err != nil {
		return "", err
	}

	min, max, dim := a.Bounds(img)
	if dim < size.Width {
		log.Debugf("crop: %s is too small, upscaling %dpx to %dpx", logName(file.Name()), dim, size.Width)
	}
	img = imageCrop(img, image.Rect(min.X, min.Y, max.X, max.Y))
	img = thumb.Resample(img, size.Width, size.Height, size.Options...)
	if err := thumb.SaveInRoot(dir, img, leaf); err != nil {
		return "", err
	}
	log.Debugf("crop: saved %s", logName(cropName))
	return cropName, nil
}

// openCachedRendition pins the smallest cached rendition that covers width, or the widest available.
// A portrait image can be narrower than the dimensions encoded in its name.
func openCachedRendition(dir *os.Root, hash string, width int) (*os.File, *io.SectionReader, error) {
	var selected *os.File
	var section *io.SectionReader
	for i, size := range thumbFileSizes {
		name := fmt.Sprintf(thumbFileNames[i], hash)
		before, err := dir.Lstat(name)
		if err != nil || !before.Mode().IsRegular() || before.Size() == 0 {
			continue
		}
		file, err := dir.Open(name)
		if err != nil {
			continue
		}
		info, err := file.Stat()
		if err != nil || !os.SameFile(info, before) {
			_ = file.Close()
			continue
		}
		if selected != nil {
			_ = selected.Close()
		}
		selected = file
		section = io.NewSectionReader(file, 0, info.Size())
		if size.Width < width {
			continue
		}
		if cfg, _, err := fs.DecodeImageConfigSection(section); err == nil && cfg.Width >= width {
			break
		}
	}
	if selected == nil {
		return nil, nil, ErrNotFound
	}
	return selected, section, nil
}
