package api

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"

	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/pkg/i18n"
)

// TestGetPlacesReverse checks that coordinates are never resolved remotely.
func TestGetPlacesReverse(t *testing.T) {
	checkRetiredPlaces(t, "/api/v1/places/reverse?lat=52.5108869&lng=13.398947", "52.5108869")
}

// TestGetPlacesSearch checks that search queries are never resolved remotely.
func TestGetPlacesSearch(t *testing.T) {
	checkRetiredPlaces(t, "/api/v1/places/search?q=Berlin&locale=en", "Berlin")
}

// checkRetiredPlaces checks that old configuration and valid sessions cannot enable geocoding.
func checkRetiredPlaces(t *testing.T, route, input string) {
	t.Helper()
	app, router, conf := NewApiTest()
	prevMode, prevDisabled := conf.AuthMode(), conf.Options().DisablePlaces
	t.Cleanup(func() {
		conf.Options().DisablePlaces = prevDisabled
		conf.SetAuthMode(prevMode)
	})
	conf.Options().DisablePlaces = false
	GetPlacesReverse(router)
	GetPlacesSearch(router)

	conf.SetAuthMode(config.AuthModePublic)
	public := PerformRequest(app, http.MethodGet, route)
	assert.Equal(t, http.StatusForbidden, public.Code)
	assert.Equal(t, i18n.Msg(i18n.ErrFeatureDisabled), gjson.Get(public.Body.String(), "error").String())
	assert.NotContains(t, public.Body.String(), input)

	conf.SetAuthMode(config.AuthModePasswd)
	token := AuthenticateAdmin(app, router)
	require.NotEmpty(t, token)
	anonymous := PerformRequest(app, http.MethodGet, route)
	assert.Equal(t, http.StatusUnauthorized, anonymous.Code)
	admin := AuthenticatedRequest(app, http.MethodGet, route, token)
	assert.Equal(t, http.StatusForbidden, admin.Code)
	assert.Equal(t, i18n.Msg(i18n.ErrFeatureDisabled), gjson.Get(admin.Body.String(), "error").String())
	assert.NotContains(t, admin.Body.String(), input)
}
