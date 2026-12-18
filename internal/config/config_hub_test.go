package config

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// TestConfig_HubRetired checks that startup preserves an existing Hub file and
// never creates one for a new workspace.
func TestConfig_HubRetired(t *testing.T) {
	for _, name := range []string{"Fresh", "Legacy"} {
		t.Run(name, func(t *testing.T) {
			c := NewMinimalTestConfig(t.TempDir())
			require.NoError(t, c.CreateDirectories())
			c.SetStarting(true)
			t.Setenv("PHOTOPRISM_CONNECT", "test-only-activation")
			legacy := []byte("Key: local-example\nSecret: test-only-legacy-value\nStatus: sponsor\n")
			mtime := time.Unix(1600000000, 0)
			if name == "Legacy" {
				file := filepath.Join(c.ConfigPath(), "hub.yaml")
				require.NoError(t, os.WriteFile(file, legacy, 0o600))
				require.NoError(t, os.Chtimes(file, mtime, mtime))
				require.Equal(t, file, c.HubConfigFile())

				// Retain historical values in the files but keep both capabilities disabled.
				require.NoError(t, os.WriteFile(c.SettingsYaml(), []byte("Features:\n  Places: true\n"), 0o600))
				opts := filepath.Join(c.ConfigPath(), "options.yml")
				require.NoError(t, os.WriteFile(opts, []byte("DisablePlaces: false\nPlacesLocale: en_US\n"), 0o600))
				require.NoError(t, c.Options().Load(opts))
				assert.Equal(t, "en-US", c.PlacesLocale())
			}

			require.NoError(t, c.InitCore())
			c.Propagate()
			assert.True(t, c.DisablePlaces())
			assert.Empty(t, c.GeoApi())
			assert.False(t, c.Settings().Features.Places)
			assert.Equal(t, Sponsor || c.Options().Sponsor, c.Sponsor())
			assert.NoFileExists(t, filepath.Join(c.ConfigPath(), "hub.yml"))
			file := filepath.Join(c.ConfigPath(), "hub.yaml")
			if name == "Fresh" {
				assert.NoFileExists(t, file)
				return
			}
			actual, err := os.ReadFile(file)
			require.NoError(t, err)
			assert.Equal(t, legacy, actual)
			info, err := os.Stat(file)
			require.NoError(t, err)
			assert.Equal(t, mtime.Unix(), info.ModTime().Unix())
		})
	}
}

// TestConfig_ClientConfigDisablePlaces checks all three browser configurations.
func TestConfig_ClientConfigDisablePlaces(t *testing.T) {
	c := NewMinimalTestConfigWithDb("client-places", t.TempDir())
	c.SetAuthMode(AuthModePasswd)
	c.Options().DisablePlaces = false
	c.Settings().Features.Places = true

	for _, cfg := range []*ClientConfig{c.ClientPublic(), c.ClientShare(), c.ClientUser(true)} {
		require.NotNil(t, cfg.Settings)
		assert.True(t, cfg.Disable.Places)
		assert.False(t, cfg.Settings.Features.Places)
		assert.Zero(t, cfg.Tier)
		assert.Empty(t, cfg.Membership)
		assert.Empty(t, cfg.Customer)
		assert.Empty(t, cfg.MapKey)
		data, err := json.Marshal(cfg)
		require.NoError(t, err)
		assert.Contains(t, string(data), "\"mapKey\":\"\"")
	}
}
