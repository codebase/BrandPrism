package server

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/sirupsen/logrus"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestLogger(t *testing.T) {
	t.Run("OmitsSignInQueries", func(t *testing.T) {
		hook := captureRecoveryLog(t, logrus.DebugLevel)
		router := gin.New()
		router.Use(Logger())
		for _, path := range []string{"/photos/api/v1/auth/github/callback", "/api/v1/oidc/redirect", "/library/login"} {
			router.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, path+"?code=private&state=private&flow=private", nil))
			require.NotNil(t, hook.LastEntry())
			assert.Contains(t, hook.LastEntry().Message, path)
			assert.NotContains(t, hook.LastEntry().Message, "private")
		}
	})
	t.Run("RedactsManagedDownloads", func(t *testing.T) {
		hook := captureRecoveryLog(t, logrus.DebugLevel)
		router := gin.New()
		router.Use(Logger())
		router.GET("/library/api/v1/public/asset-links/:token", func(c *gin.Context) {
			c.Status(http.StatusNotFound)
		})
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/library/api/v1/public/asset-links/sample-secret?q=discard", nil))

		require.Len(t, hook.AllEntries(), 1)
		entry := hook.LastEntry()
		assert.Contains(t, entry.Message, "/library/api/v1/public/asset-links/")
		assert.NotContains(t, entry.Message, "sample-secret")
		assert.NotContains(t, entry.Message, "discard")
	})
	t.Run("LogsRequest", func(t *testing.T) {
		hook := captureRecoveryLog(t, logrus.DebugLevel)

		router := gin.New()
		router.Use(Logger())
		router.GET("/teapot", func(c *gin.Context) {
			c.Status(http.StatusTeapot)
		})

		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/teapot?q=1", nil))

		assert.Equal(t, http.StatusTeapot, w.Code)
		require.Len(t, hook.AllEntries(), 1)

		entry := hook.LastEntry()
		assert.Equal(t, logrus.DebugLevel, entry.Level)
		assert.Contains(t, entry.Message, "server: GET /teapot?q=1 (418)")
	})
	t.Run("SilentAboveDebugLevel", func(t *testing.T) {
		hook := captureRecoveryLog(t, logrus.InfoLevel)

		router := gin.New()
		router.Use(Logger())
		router.GET("/ok", func(c *gin.Context) {
			c.Status(http.StatusOK)
		})

		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/ok", nil))

		assert.Equal(t, http.StatusOK, w.Code)
		assert.Empty(t, hook.AllEntries())
	})
}
