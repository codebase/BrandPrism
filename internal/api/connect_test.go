package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"

	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/internal/mutex"
	"github.com/photoprism/photoprism/pkg/i18n"
)

func TestConnect(t *testing.T) {
	t.Run("NoNameOrToken", func(t *testing.T) {
		app, router, _ := NewApiTest()
		Connect(router)
		r := PerformRequest(app, "PUT", "/api/v1/connect")
		assert.Equal(t, 404, r.Code)
	})
	t.Run("NoName", func(t *testing.T) {
		app, router, _ := NewApiTest()
		Connect(router)
		r := PerformRequest(app, "PUT", "/api/v1/connect/")
		assert.Equal(t, 404, r.Code)
	})
	t.Run("NoToken", func(t *testing.T) {
		app, router, _ := NewApiTest()
		Connect(router)
		r := PerformRequest(app, "PUT", "/api/v1/connect/hub/")
		assert.Equal(t, 307, r.Code)
	})
	t.Run("InvalidUrl", func(t *testing.T) {
		app, router, _ := NewApiTest()
		Connect(router)
		r := PerformRequest(app, "PUT", "/api/v1/connect/hub/a")
		assert.Equal(t, 404, r.Code)
	})
	t.Run("Redirect", func(t *testing.T) {
		app, router, _ := NewApiTest()
		Connect(router)
		r := PerformRequest(app, "PUT", "/api/v1/connect/hub/foobar123")
		assert.NotEqual(t, 301, r.Code)
	})
	t.Run("HasNameAndToken", func(t *testing.T) {
		app, router, _ := NewApiTest()
		Connect(router)
		r := PerformRequestWithBody(app, "PUT", "/api/v1/connect/hub/", `{"Token": "foobar123"}`)
		assert.NotEqual(t, 200, r.Code)
	})
	t.Run("RetiredHub", func(t *testing.T) {
		app, router, conf := NewApiTest()
		old := conf.AuthMode()
		t.Cleanup(func() { conf.SetAuthMode(old) })
		Connect(router)
		const route = "/api/v1/connect/hub"
		const token = "test-activation-only"
		const data = `{"Token":"` + token + `"}`
		conf.SetAuthMode(config.AuthModePublic)
		assert.Equal(t, http.StatusForbidden, PerformRequestWithBody(app, http.MethodPut, route, data).Code)

		conf.SetAuthMode(config.AuthModePasswd)
		auth := AuthenticateAdmin(app, router)
		require.NotEmpty(t, auth)
		assert.Equal(t, http.StatusUnauthorized, PerformRequestWithBody(app, http.MethodPut, route, data).Code)
		before := mutex.Restart.Load()
		r := AuthenticatedRequestWithBody(app, http.MethodPut, route, data, auth)
		assert.Equal(t, http.StatusForbidden, r.Code)
		assert.Equal(t, i18n.Msg(i18n.ErrFeatureDisabled), gjson.Get(r.Body.String(), "error").String())
		assert.NotContains(t, r.Body.String(), token)
		assert.Equal(t, before, mutex.Restart.Load())
	})
	t.Run("BodyRemainsUnread", func(t *testing.T) {
		app, router, _ := NewApiTest()
		Connect(router)
		reader := strings.NewReader("opaque")
		req := httptest.NewRequest(http.MethodPut, "/api/v1/connect/hub", reader)
		req.ContentLength = -1
		app.ServeHTTP(httptest.NewRecorder(), req)
		assert.Equal(t, reader.Size(), int64(reader.Len()))
	})
	t.Run("RequestTooLarge", func(t *testing.T) {
		app, router, _ := NewApiTest()
		Connect(router)

		body := `{"Token":"` + strings.Repeat("a", int(MaxAuthRequestBytes)) + `"}`
		r := PerformRequestWithBody(app, http.MethodPut, "/api/v1/connect/hub", body)

		assert.Equal(t, http.StatusRequestEntityTooLarge, r.Code)
	})
}
