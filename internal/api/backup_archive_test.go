package api

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"io"
	iofs "io/fs"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/pkg/fs"
)

// TestWriteLibraryBackup verifies that a portable backup preserves bytes and omits private files.
func TestWriteLibraryBackup(t *testing.T) {
	c := config.NewMinimalTestConfig(t.TempDir())
	c.Options().OriginalsPath = t.TempDir()
	c.Options().SidecarPath = t.TempDir()
	c.Options().StoragePath = filepath.Join(c.OriginalsPath(), "storage")
	write := func(root, name string, data []byte) {
		t.Helper()
		path := filepath.Join(root, name)
		require.NoError(t, os.MkdirAll(filepath.Dir(path), fs.ModeDir))
		require.NoError(t, os.WriteFile(path, data, fs.ModeFile))
	}
	media := []string{"Campaign/Logo.svg", "Brand.pdf", "Hero.webp", "Film.MP4", "Voice.wav", "Photo.jpg", "Photo.xmp", "Font.woff2", "Artwork.fig"}
	payload := bytes.Repeat([]byte("BrandPrism"), 15000)
	for _, name := range media {
		write(c.OriginalsPath(), name, payload)
	}
	for _, name := range []string{".env", ".private/hidden.jpg", "private.key", "settings.yml", "index.db", "storage/cache/preview.jpg", "file.unknown"} {
		write(c.OriginalsPath(), name, []byte("excluded"))
	}
	write(c.SidecarPath(), "Campaign/Logo.yml", []byte("Title: Logo"))
	write(c.SidecarPath(), "credentials.json", []byte("excluded"))
	outside := t.TempDir()
	write(outside, "private.jpg", []byte("excluded"))
	require.NoError(t, os.Symlink(outside, filepath.Join(c.OriginalsPath(), "link")))
	require.NoError(t, os.Symlink(filepath.Join(outside, "private.jpg"), filepath.Join(c.OriginalsPath(), "link.jpg")))

	var buf bytes.Buffer
	require.NoError(t, writeLibraryBackup(t.Context(), c, &buf, false))
	z, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	require.NoError(t, err)
	require.Len(t, z.File, len(media)+2)
	for _, name := range media {
		data, readErr := iofs.ReadFile(z, "originals/"+name)
		require.NoError(t, readErr)
		require.Equal(t, payload, data)
	}
	data, err := iofs.ReadFile(z, "sidecar/Campaign/Logo.yml")
	require.NoError(t, err)
	require.Equal(t, "Title: Logo", string(data))
	data, err = iofs.ReadFile(z, "manifest.json")
	require.NoError(t, err)
	var m libraryManifest
	require.NoError(t, json.Unmarshal(data, &m))
	require.Equal(t, len(media), m.Originals)
	require.Equal(t, 1, m.Sidecars)
	require.Equal(t, 10, m.Skipped)
}

// TestWriteLibraryBackupMetadata exercises the native album and photo export against seeded records.
func TestWriteLibraryBackupMetadata(t *testing.T) {
	var buf bytes.Buffer
	z := zip.NewWriter(&buf)
	var m libraryManifest
	require.NoError(t, backupMetadata(t.Context(), z, config.TestConfig().Db(), &m))
	require.NoError(t, z.Close())
	require.Positive(t, m.Albums)
	require.Positive(t, m.Photos)
	r, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	require.NoError(t, err)
	require.Len(t, r.File, m.Albums+1)
	for _, entry := range r.File {
		require.True(t, backupEntryAllowed(entry.Name))
	}
	data, err := iofs.ReadFile(r, "photos.jsonl")
	require.NoError(t, err)
	require.Equal(t, m.Photos, bytes.Count(data, []byte("\n")))
	for _, line := range bytes.Split(bytes.TrimSpace(data), []byte("\n")) {
		require.True(t, json.Valid(line))
	}
}

type failedBackupOutput struct{}

// Write simulates the temporary volume running out of space when the ZIP closes.
func (failedBackupOutput) Write([]byte) (int, error) { return 0, io.ErrClosedPipe }

// TestWriteLibraryBackupErrors covers unsafe names, cancellation and ZIP finalization failures.
func TestWriteLibraryBackupErrors(t *testing.T) {
	for _, name := range []string{".", "/absolute.jpg", "../bad.jpg", "bad/../file.jpg", "C:/file.jpg", "bad\\file.jpg", "bad\nname.jpg", ".env", ".hidden/name.jpg"} {
		require.False(t, backupEntryAllowed(name), name)
	}
	c := config.NewMinimalTestConfig(t.TempDir())
	c.Options().OriginalsPath = t.TempDir()
	c.Options().SidecarPath = t.TempDir()
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	require.ErrorIs(t, writeLibraryBackup(ctx, c, io.Discard, false), context.Canceled)
	require.ErrorIs(t, writeLibraryBackup(t.Context(), c, failedBackupOutput{}, false), io.ErrClosedPipe)
}
