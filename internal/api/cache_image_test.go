package api

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestCacheImageBoundaries(t *testing.T) {
	dir, other := t.TempDir(), t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(other, "photo.jpg"), []byte("outside"), 0o600))
	img := filepath.Join(dir, "photo.jpg")
	require.NoError(t, os.WriteFile(img, []byte("preview"), 0o600))
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	require.False(t, serveThumbnail(c, dir, filepath.Join(other, "photo.jpg"), "", true))
	require.Empty(t, recorder.Body.Bytes())
	c.Request.Header.Set("Range", "bytes=1-3")
	require.True(t, serveThumbnail(c, dir, img, "", true))
	require.Equal(t, http.StatusPartialContent, recorder.Code)
	require.Equal(t, "rev", recorder.Body.String())
}

func TestCacheImageConfiguredRootAlias(t *testing.T) {
	base := t.TempDir()
	alias := filepath.Join(t.TempDir(), "cache")
	if err := os.Symlink(base, alias); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	resolved, err := filepath.EvalSymlinks(base)
	require.NoError(t, err)
	img := filepath.Join(resolved, "photo.jpg")
	require.NoError(t, os.WriteFile(img, []byte("preview"), 0o600))
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	require.True(t, serveThumbnail(c, alias, img, "", true))
	require.Equal(t, "preview", recorder.Body.String())
}

func TestCacheImageLinkedDirectory(t *testing.T) {
	dir, other := t.TempDir(), t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(other, "photo.jpg"), []byte("outside"), 0o600))
	if err := os.Symlink(other, filepath.Join(dir, "share")); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	for _, create := range []bool{false, true} {
		_, err := openShareCache(dir, create)
		require.Error(t, err)
	}
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	require.False(t, serveThumbnail(c, dir, filepath.Join(dir, "share", "photo.jpg"), "", true))
	require.Empty(t, recorder.Body.Bytes())
}

func TestImportSubdir(t *testing.T) {
	base := t.TempDir()
	sub := filepath.Join(base, "job", "photos")
	require.NoError(t, os.MkdirAll(sub, 0o700))
	for _, name := range []string{"", ".", "..", "../photos", "job/../job", "/", "//", "//job", "job//photos", "job/./photos", "job/photos//", "job/photos?"} {
		_, err := importSubdir(base, name)
		require.Error(t, err, name)
	}
	selected, err := importSubdir(base, "/job/photos/")
	require.NoError(t, err)
	defer selected.root.Close()
	require.Equal(t, filepath.Join("job", "photos"), selected.name)
	require.True(t, selected.matches())
	require.NoError(t, os.Rename(sub, sub+".previous"))
	require.NoError(t, os.Mkdir(sub, 0o700))
	require.False(t, selected.matches())
	removed, err := selected.removeEmpty()
	require.Error(t, err)
	require.False(t, removed)
	require.DirExists(t, sub)

	dir, err := importSubdir(base, "job/photos")
	require.NoError(t, err)
	defer dir.root.Close()
	removed, err = dir.removeEmpty()
	require.NoError(t, err)
	require.True(t, removed)
	require.NoDirExists(t, sub)
	if err = os.Symlink(base, sub); err == nil {
		_, err = importSubdir(base, "job/photos")
		require.Error(t, err)
	}
}
