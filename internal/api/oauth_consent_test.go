package api

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/sirupsen/logrus"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
	"golang.org/x/time/rate"

	"github.com/photoprism/photoprism/internal/server/limiter"
	"github.com/photoprism/photoprism/pkg/rnd"
)

func TestOAuthConsentCatalogClient(t *testing.T) {
	app, router, conf, client := prepareAppFlowTest(t, "mcp brands assets")
	q := testAuthorizeQuery(conf, client.ClientUID)
	q.Set("scope", "mcp brands assets")
	id := authorizeRequestID(t, app, q)
	admin := AuthenticateAdmin(app, router)
	deleteSessionOnCleanup(t, admin)
	r := AuthenticatedRequestWithBody(app, http.MethodPost, "/api/v1/oauth/consent", `{"request":"`+id+`"}`, admin)
	require.Equal(t, http.StatusOK, r.Code, r.Body.String())
	require.False(t, gjson.Get(r.Body.String(), "agent").Exists())
	names := make([]string, 0, 3)
	for _, scope := range gjson.Get(r.Body.String(), "scopes").Array() {
		names = append(names, scope.Get("name").String())
	}
	require.ElementsMatch(t, []string{"mcp", "brands", "assets"}, names)
}

func TestOAuthConsentRequest_HeaderToken(t *testing.T) {
	app, router, _, _ := prepareAppFlowTest(t, "mcp")
	hook := captureAuditLog(t)
	body := `{"request":"0123456789abcdef0123456789abcdef0123456789abcdef"}`

	// refusals returns the levels of the audit entries for a header token without a session.
	refusals := func() (result []logrus.Level) {
		for _, e := range hook.AllEntries() {
			if strings.Contains(e.Message, "no active session for header token") {
				result = append(result, e.Level)
			}
		}

		return result
	}

	t.Run("WithoutSession", func(t *testing.T) {
		hook.Reset()
		r := AuthenticatedRequestWithBody(app, http.MethodPost, "/api/v1/oauth/consent", body, rnd.AuthToken())
		assert.Equal(t, http.StatusUnauthorized, r.Code)
		assert.Equal(t, []logrus.Level{logrus.WarnLevel}, refusals())
		assert.Contains(t, hook.LastEntry().Message, "oauth2 › view consent › no active session for header token › denied")
	})
	t.Run("Malformed", func(t *testing.T) {
		hook.Reset()
		r := AuthenticatedRequestWithBody(app, http.MethodPost, "/api/v1/oauth/consent/approve", body, "not-a-token")
		assert.Equal(t, http.StatusUnauthorized, r.Code)
		assert.Empty(t, refusals())
	})
	t.Run("Missing", func(t *testing.T) {
		hook.Reset()
		r := PerformRequestWithBody(app, http.MethodPost, "/api/v1/oauth/consent/deny", body)
		assert.Equal(t, http.StatusUnauthorized, r.Code)
		assert.Empty(t, refusals())
	})
	t.Run("BoundedByLimit", func(t *testing.T) {
		origAuth := limiter.Auth
		limiter.Auth = limiter.NewLimit(rate.Every(24*time.Hour), 3)
		t.Cleanup(func() { limiter.Auth = origAuth })

		hook.Reset()

		for range 5 {
			AuthenticatedRequestWithBody(app, http.MethodPost, "/api/v1/oauth/consent", body, rnd.AuthToken())
		}

		assert.Len(t, refusals(), 3)
	})
	t.Run("ValidSession", func(t *testing.T) {
		authToken := AuthenticateAdmin(app, router)
		hook.Reset()
		r := AuthenticatedRequestWithBody(app, http.MethodPost, "/api/v1/oauth/consent", body, authToken)
		assert.Equal(t, http.StatusNotFound, r.Code)
		assert.Empty(t, refusals())
	})
}
