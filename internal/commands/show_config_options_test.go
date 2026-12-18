package commands

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestShowConfigOptionsCommand(t *testing.T) {
	// Run command with test context.
	output, err := RunWithTestContext(ShowConfigOptionsCommand, []string{"config-options", "--md"})

	assert.NoError(t, err)
	assert.Contains(t, output, "PHOTOPRISM_IMPORT_PATH")
	assert.Contains(t, output, "PHOTOPRISM_HTTP_HEADER_TIMEOUT")
	assert.Contains(t, output, "PHOTOPRISM_HTTP_HEADER_BYTES")
	assert.Contains(t, output, "PHOTOPRISM_HTTP_IDLE_TIMEOUT")
}

func TestShowConfigOptionsPrivate(t *testing.T) {
	const sentinel = "test-only-config-credential"
	for _, name := range []string{"PHOTOPRISM_ADMIN_PASSWORD", "PHOTOPRISM_DATABASE_PASSWORD", "PHOTOPRISM_DATABASE_DSN", "PHOTOPRISM_JOIN_TOKEN", "PHOTOPRISM_OIDC_SECRET", "PHOTOPRISM_NODE_CLIENT_SECRET"} {
		t.Setenv(name, sentinel)
	}
	for _, format := range []string{"", "--json", "--csv", "--tsv", "--md"} {
		args := []string{"config-options"}
		if format != "" {
			args = append(args, format)
		}
		out, err := RunWithTestContext(ShowConfigOptionsCommand, args)
		assert.NoError(t, err)
		assert.Contains(t, out, "PHOTOPRISM_ADMIN_PASSWORD")
		assert.NotContains(t, out, sentinel)
		assert.Contains(t, out, "PHOTOPRISM_PASSWORD_LENGTH")
		assert.Contains(t, out, "default minimum 8 characters")
		assert.Contains(t, out, "maximum 72 bytes")
	}
}
