package commands

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/pkg/fs"
	"github.com/stretchr/testify/require"
)

// TestValidateManagedStorage checks configuration before starting a server or contacting a bucket.
func TestValidateManagedStorage(t *testing.T) {
	c := config.NewMinimalTestConfig(t.TempDir())
	c.Options().OriginalsPath = t.TempDir()
	c.Options().StoragePath = t.TempDir()
	for _, k := range []string{"ASSET_STORAGE", "S3_ENDPOINT", "S3_BUCKET", "S3_REGION", "S3_PREFIX", "S3_PATH_STYLE", "S3_ACCESS_KEY_ID_FILE", "S3_SECRET_ACCESS_KEY_FILE", "S3_SESSION_TOKEN_FILE", "PLAN"} {
		t.Setenv("BRANDPRISM_"+k, "")
	}
	require.NoError(t, validateManagedStorage(c))
	t.Setenv("BRANDPRISM_ASSET_STORAGE", "unsupported")
	require.Error(t, validateManagedStorage(c))
	t.Setenv("BRANDPRISM_ASSET_STORAGE", "s3")
	require.Error(t, validateManagedStorage(c))
	t.Setenv("BRANDPRISM_S3_BUCKET", "demo-bucket")
	t.Setenv("BRANDPRISM_S3_REGION", "us-east-1")
	dir := t.TempDir()
	for _, key := range []string{"ACCESS_KEY_ID", "SECRET_ACCESS_KEY"} {
		file := filepath.Join(dir, key)
		require.NoError(t, os.WriteFile(file, []byte("test-only-credential"), fs.ModeSecretFile))
		t.Setenv("BRANDPRISM_S3_"+key+"_FILE", file)
	}
	require.NoError(t, validateManagedStorage(c))
	c.Options().OriginalsPath = dir
	require.Error(t, validateManagedStorage(c))
}
