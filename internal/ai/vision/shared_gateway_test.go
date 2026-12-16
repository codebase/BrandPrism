package vision

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/ai/vision/ollama"
	"github.com/photoprism/photoprism/pkg/media"
)

// TestSharedVisionProfile verifies the shipped model using a fake gateway and a temporary credential.
func TestSharedVisionProfile(t *testing.T) {
	oldConfig := Config
	oldKey, hasKey := envKeys.Load(ollama.APIKeyEnv)
	t.Cleanup(func() {
		Config = oldConfig
		if hasKey {
			envKeys.Store(ollama.APIKeyEnv, oldKey)
		} else {
			envKeys.Delete(ollama.APIKeyEnv)
		}
	})

	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodPost, r.Method)
		assert.Equal(t, "/api/generate", r.URL.Path)
		assert.Equal(t, "Bearer sample-workspace-token", r.Header.Get("Authorization"))

		var req struct {
			Model  string   `json:"model"`
			Images []string `json:"images"`
		}
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&req))
		assert.Equal(t, "brandprism-caption:latest", req.Model)
		assert.Len(t, req.Images, 1)
		assert.NoError(t, json.NewEncoder(w).Encode(ollama.Response{Model: req.Model, Response: "A cat on a rug."}))
	}))
	defer gateway.Close()

	token := filepath.Join(t.TempDir(), "token")
	require.NoError(t, os.WriteFile(token, []byte("sample-workspace-token\n"), 0600))
	t.Setenv("BRANDPRISM_VISION_URL", gateway.URL)
	t.Setenv(ollama.APIKeyEnv, "")
	t.Setenv(ollama.APIKeyFileEnv, token)
	loadEnvKeyFromFile(ollama.APIKeyEnv, ollama.APIKeyFileEnv)

	Config = NewConfig()
	require.NoError(t, Config.Load("../../../docs/brandprism/shared-vision.yml"))
	require.Equal(t, RunNewlyIndexed, Config.RunType(ModelTypeCaption))

	result, _, err := GenerateCaption(Files{samplesPath + "/cat_224.jpeg"}, media.SrcLocal)
	require.NoError(t, err)
	require.NotNil(t, result)
	assert.Equal(t, "A cat on a rug.", result.Text)
	assert.Empty(t, os.Getenv(ollama.APIKeyEnv))
}
