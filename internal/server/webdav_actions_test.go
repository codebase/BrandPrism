package server

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/sirupsen/logrus"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/event"
)

func TestWebDAVSetFavoriteFlag_CreatesYamlOnce(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "img.jpg")
	assert.NoError(t, os.WriteFile(file, []byte("x"), 0o600))
	parent, err := os.OpenRoot(dir)
	require.NoError(t, err)
	defer parent.Close()
	// First call creates YAML
	WebDAVSetFavoriteFlag(parent, filepath.Base(file))
	// YAML is written next to file without the media extension (AbsPrefix)
	yml := filepath.Join(filepath.Dir(file), "img.yml")
	assert.FileExists(t, yml)
	// Write a marker and ensure second call doesn't overwrite content
	// #nosec G304 -- test reads file created in a temp directory.
	orig, _ := os.ReadFile(yml)
	WebDAVSetFavoriteFlag(parent, filepath.Base(file))
	// #nosec G304 -- test reads file created in a temp directory.
	now, _ := os.ReadFile(yml)
	assert.Equal(t, string(orig), string(now))
}

func TestWebDAVSetFavoriteFlag_WriteErrorGoesToSystemLog(t *testing.T) {
	dir := t.TempDir()
	// A closed directory fails sidecar creation without requiring privileged filesystem setup.
	parent, err := os.OpenRoot(dir)
	require.NoError(t, err)
	require.NoError(t, parent.Close())
	file := filepath.Join(dir, "img.jpg")
	hook := &logCapture{}
	event.SystemLog.ReplaceHooks(logrus.LevelHooks{})
	event.SystemLog.AddHook(hook)
	defer event.SystemLog.ReplaceHooks(logrus.LevelHooks{})

	WebDAVSetFavoriteFlag(parent, filepath.Base(file))

	var found bool
	for _, e := range hook.entries {
		if e.Level == logrus.ErrorLevel {
			found = true
		}
	}
	assert.True(t, found, "sidecar write failure must be logged on the system log")
	assert.NoFileExists(t, filepath.Join(dir, "img.yml"))
}

func TestWebDAVSetFileMtime_NoFuture(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "a.txt")
	assert.NoError(t, os.WriteFile(file, []byte("x"), 0o600))
	// Set a past mtime
	parent, err := os.OpenRoot(dir)
	require.NoError(t, err)
	defer parent.Close()
	WebDAVSetFileMtime(parent, filepath.Base(file), 946684800) // 2000-01-01 UTC
	after, _ := os.Stat(file)
	// Compare seconds to avoid platform-specific rounding
	got := after.ModTime().Unix()
	assert.Equal(t, int64(946684800), got)
}
