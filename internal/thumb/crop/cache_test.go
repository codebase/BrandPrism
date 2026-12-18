package crop

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/pkg/fs"
)

func TestFileName(t *testing.T) {
	t.Run("RejectsAliases", func(t *testing.T) {
		const hash = "147da9f0261e2d81e9a52b266f1945556588bb78"
		for _, pair := range [][2]string{{"bad/name", "042008007010"}, {hash, "0420080070/0"}, {hash, "04200800701A"}, {hash, ""}} {
			name, err := FileName(pair[0], pair[1], 160, 160, "cache")
			assert.Error(t, err)
			assert.Empty(t, name)
		}
	})
	t.Run("Crop160", func(t *testing.T) {
		result, err := FileName("147da9f0261e2d81e9a52b266f1945556588bb78", "042008007010", 160, 160, "/example")

		if err != nil {
			t.Fatal(err)
		}

		assert.Equal(t, "/example/1/4/7/147da9f0261e2d81e9a52b266f1945556588bb78_160x160_crop_042008007010.jpg", result)
	})
	t.Run("InvalidSize", func(t *testing.T) {
		result, err := FileName("147da9f0261e2d81e9a52b266f1945556588bb78", "042008007010", 15000, 160, "/example")

		if err == nil {
			t.Fatal("error expected")
		}

		assert.Equal(t, "crop: invalid size 15000x160", err.Error())
		assert.Empty(t, result)
	})
	t.Run("InvalidHash", func(t *testing.T) {
		result, err := FileName("147", "042008007010", 160, 160, "/example")

		if err == nil {
			t.Fatal("error expected")
		}

		assert.Equal(t, "crop: invalid file hash 147", err.Error())
		assert.Empty(t, result)
	})
	t.Run("InvalidPath", func(t *testing.T) {
		result, err := FileName("147da9f0261e2d81e9a52b266f1945556588bb78", "042008007010", 160, 160, "")

		if err == nil {
			t.Fatal("error expected")
		}

		assert.Equal(t, "crop: cache path missing", err.Error())
		assert.Empty(t, result)
	})
}

// TestFromRequest checks that cached crops and renditions stay in their selected directory.
func TestFromRequest(t *testing.T) {
	const hash = "bccfeaa526a36e19b555fd4ca5e8f767d5604289"
	const area = "042008007010"
	size := Sizes[Tile160]
	t.Run("CacheHit", func(t *testing.T) {
		base := t.TempDir()
		name, err := FileName(hash, area, size.Width, size.Height, base)
		require.NoError(t, err)
		require.NoError(t, fs.WriteFile(name, []byte("cached"), fs.ModeFile))
		result, err := FromRequest(hash, area, size, base)
		require.NoError(t, err)
		assert.Equal(t, name, result)
	})
	t.Run("LinkedDirectory", func(t *testing.T) {
		base := t.TempDir()
		outside, err := filepath.Abs("testdata/b")
		require.NoError(t, err)
		if err = os.Symlink(outside, filepath.Join(base, "b")); err != nil {
			t.Skipf("symlinks unavailable: %v", err)
		}
		_, err = FromRequest(hash, area, size, base)
		assert.Error(t, err)
	})
	t.Run("LinkedFiles", func(t *testing.T) {
		base := t.TempDir()
		parent := filepath.Join(base, "b", "c", "c")
		require.NoError(t, fs.MkdirAll(parent))
		name := hash + "_720x720_fit.jpg"
		original, err := filepath.Abs(filepath.Join("testdata/b/c/c", name))
		require.NoError(t, err)
		if err = os.Symlink(original, filepath.Join(parent, name)); err != nil {
			t.Skipf("symlinks unavailable: %v", err)
		}
		_, err = FromRequest(hash, area, size, base)
		assert.ErrorIs(t, err, ErrNotFound)
		output, err := FileName(hash, area, size.Width, size.Height, base)
		require.NoError(t, err)
		require.NoFileExists(t, output)
		require.NoError(t, os.Symlink(original, output))
		_, err = FromCache(hash, area, size, base)
		assert.Error(t, err)
		_, err = FromRequest(hash, area, size, base)
		assert.ErrorIs(t, err, os.ErrInvalid)
	})
}

// TestOpenCachedRendition covers measured widths and the widest fallback.
func TestOpenCachedRendition(t *testing.T) {
	root, err := os.OpenRoot("testdata/b/c/c")
	require.NoError(t, err)
	defer root.Close()
	const hash = "bccfeaa526a36e19b555fd4ca5e8f767d5604289"
	for _, check := range []struct{ width, expected int }{{60, 479}, {500, 681}, {4000, 681}} {
		file, input, err := openCachedRendition(root, hash, check.width)
		require.NoError(t, err)
		cfg, _, err := fs.DecodeImageConfigSection(input)
		require.NoError(t, file.Close())
		require.NoError(t, err)
		assert.Equal(t, check.expected, cfg.Width)
	}
}

// TestFromCache verifies that a missing crop is reported without its full file hash.
func TestFromCache(t *testing.T) {
	t.Run("NotFound", func(t *testing.T) {
		fileName, err := FromCache("147da9f0261e2d81e9a52b266f1945556588bb78", "042008007010", Sizes[Tile160], t.TempDir())
		assert.Error(t, err)
		assert.Contains(t, fileName, "147da9f0261e2d81e9a52b266f1945556588bb78")
		assert.Equal(t, "147***_160x160_crop_042008007010.jpg not found", err.Error())
	})
}
