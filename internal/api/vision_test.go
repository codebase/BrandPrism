package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync/atomic"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/ai/vision"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/pkg/http/scheme"
	"github.com/photoprism/photoprism/pkg/media"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// TestAbortVisionApiDisabled checks that the helper answers and aborts only when the Vision API is disabled.
func TestAbortVisionApiDisabled(t *testing.T) {
	conf := get.Config()
	orig := conf.Options().VisionApi
	t.Cleanup(func() { conf.Options().VisionApi = orig })

	newContext := func() (*gin.Context, *httptest.ResponseRecorder) {
		gin.SetMode(gin.TestMode)
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodPost, "/api/v1/vision/labels", nil)
		return c, w
	}

	t.Run("Enabled", func(t *testing.T) {
		conf.Options().VisionApi = true
		c, w := newContext()
		assert.False(t, abortVisionApiDisabled(c))
		assert.False(t, c.IsAborted())
		assert.Zero(t, w.Body.Len())
	})
	t.Run("Disabled", func(t *testing.T) {
		conf.Options().VisionApi = false
		c, w := newContext()
		assert.True(t, abortVisionApiDisabled(c))
		assert.True(t, c.IsAborted())
		assert.Equal(t, http.StatusForbidden, w.Code)

		var resp vision.ApiResponse
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &resp))
		assert.True(t, rnd.IsUUID(resp.Id), resp.Id)
		assert.Equal(t, http.StatusForbidden, resp.Code)
		assert.Equal(t, "Forbidden", resp.Error)
	})
}

// TestVisionRemoteImages checks all three handlers against a disposable Vision service.
func TestVisionRemoteImages(t *testing.T) {
	app, router, conf := NewApiTest()
	PostVisionLabels(router)
	PostVisionCaption(router)
	PostVisionNsfw(router)

	prevConfig, prevAPI := vision.Config, conf.Options().VisionApi
	t.Cleanup(func() {
		vision.Config, conf.Options().VisionApi = prevConfig, prevAPI
	})
	conf.Options().VisionApi = true

	filename, err := filepath.Abs("./testdata/cat_224x224.jpg")
	require.NoError(t, err)
	input, err := vision.NewApiRequestImages(vision.Files{filename}, scheme.Data, media.SrcLocal)
	require.NoError(t, err)
	var calls atomic.Int32
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		var request vision.ApiRequest
		assert.NoError(t, json.NewDecoder(r.Body).Decode(&request))
		assert.Equal(t, input.Images, request.Images)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"code":200,"result":{"labels":[{"name":"cat"}],"caption":{"text":"A cat."},"nsfw":[{"score":0.01}]}}`))
	}))
	defer service.Close()
	vision.Config = &vision.ConfigValues{Thresholds: vision.DefaultThresholds}
	for _, kind := range []vision.ModelType{vision.ModelTypeLabels, vision.ModelTypeCaption, vision.ModelTypeNsfw} {
		vision.Config.Models = append(vision.Config.Models, &vision.Model{
			Type: kind, Name: kind,
			Service: vision.Service{Uri: service.URL, Method: http.MethodPost, RequestFormat: vision.ApiFormatVision, ResponseFormat: vision.ApiFormatVision, FileScheme: scheme.Data},
		})
	}

	for _, name := range []string{"labels", "caption", "nsfw"} {
		t.Run(name, func(t *testing.T) {
			before := calls.Load()
			for _, invalid := range []string{filename, "file://" + filename, "data:text/plain;base64,Y2F0"} {
				payload, err := json.Marshal(vision.ApiRequest{Images: vision.Files{input.Images[0], invalid}})
				require.NoError(t, err)
				resp := PerformRequestWithBody(app, http.MethodPost, "/api/v1/vision/"+name, string(payload))
				assert.Equal(t, http.StatusBadRequest, resp.Code)
			}
			require.Equal(t, before, calls.Load())
			valid, err := input.JSON()
			require.NoError(t, err)
			resp := PerformRequestWithBody(app, http.MethodPost, "/api/v1/vision/"+name, string(valid))
			require.Equal(t, http.StatusOK, resp.Code, resp.Body.String())
			require.Equal(t, before+1, calls.Load())
		})
	}
}
