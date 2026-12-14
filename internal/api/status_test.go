package api

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestGetStatus(t *testing.T) {
	t.Run("Success", func(t *testing.T) {
		app, router, _ := NewApiTest()
		GetStatus(router)
		r := PerformRequest(app, "GET", "/api/v1/status")
		assert.Equal(t, http.StatusOK, r.Code)
		// This public response must contain only health and static protocol support.
		assert.JSONEq(t, `{"status":"operational","brandprism":{"guidedAgents":1,"assetReview":1}}`, r.Body.String())
	})
}
