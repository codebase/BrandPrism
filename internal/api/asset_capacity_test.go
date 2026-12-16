package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"syscall"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/mattn/go-sqlite3"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/pkg/i18n"
)

func TestAssetStorageCapacityErrors(t *testing.T) {
	for _, tc := range []struct {
		name string
		err  error
		code int
	}{
		{"data volume", &os.PathError{Op: "write", Path: "private-path", Err: syscall.ENOSPC}, http.StatusInsufficientStorage},
		{"volume quota", &os.PathError{Op: "sync", Path: "private-path", Err: syscall.EDQUOT}, http.StatusInsufficientStorage},
		{"sqlite full", sqlite3.Error{Code: sqlite3.ErrFull}, http.StatusInsufficientStorage},
		{"sqlite busy", sqlite3.Error{Code: sqlite3.ErrBusy}, http.StatusInternalServerError},
		{"unrelated message", errors.New("no space left on device"), http.StatusInternalServerError},
		{"backend unavailable", errAssetBackend, http.StatusServiceUnavailable},
		{"upload limit", errAssetLarge, http.StatusRequestEntityTooLarge},
	} {
		t.Run(tc.name, func(t *testing.T) {
			res := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(res)
			c.Request = httptest.NewRequest(http.MethodPost, "/api/v1/assets", nil)
			assetError(c, fmt.Errorf("staging: %w", tc.err))
			require.True(t, c.IsAborted())
			require.Equal(t, tc.code, res.Code)
			require.NotContains(t, res.Body.String(), "private-path")
			var body i18n.Response
			require.NoError(t, json.Unmarshal(res.Body.Bytes(), &body))
			if tc.code == http.StatusInsufficientStorage {
				require.Equal(t, "storage_full", body.Details)
				require.Empty(t, res.Header().Get("Retry-After"))
			} else {
				require.NotEqual(t, "storage_full", body.Details)
			}
		})
	}
}
