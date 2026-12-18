package commands

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"

	"github.com/photoprism/photoprism/internal/service/cluster"
	"github.com/photoprism/photoprism/pkg/fs"
)

func newCredentialPath(t *testing.T) string {
	t.Helper()
	return filepath.Join(t.TempDir(), "issued.json")
}

func readPrivateOutput(t *testing.T, path string) string {
	t.Helper()
	info, err := os.Lstat(path)
	require.NoError(t, err)
	require.True(t, info.Mode().IsRegular())
	require.Equal(t, fs.ModeSecretFile, info.Mode().Perm())
	data, err := os.ReadFile(path)
	require.NoError(t, err)
	require.NotEmpty(t, data)
	return string(data)
}

func assertPrivateSummary(t *testing.T, stdout, private string) {
	t.Helper()
	require.True(t, gjson.Valid(private))
	for _, key := range []string{"Secrets.ClientSecret", "Database.Password", "Database.DSN"} {
		if issued := gjson.Get(private, key).String(); issued != "" {
			assert.NotContains(t, stdout, issued)
		}
		if gjson.Valid(stdout) {
			assert.False(t, gjson.Get(stdout, key).Exists())
		}
	}
}

func TestCredentialOutput(t *testing.T) {
	var calls atomic.Int32
	portal := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if strings.Contains(r.URL.Path, "/nodes/register") {
			_ = json.NewEncoder(w).Encode(cluster.RegisterResponse{
				Node:     cluster.Node{Name: "pp-private", Role: cluster.RoleInstance},
				Database: cluster.RegisterDatabase{User: "pp-user", Password: "fixture-credential", DSN: "pp-user:fixture-credential@tcp(db:3306)/test"},
				Secrets:  &cluster.RegisterSecrets{ClientSecret: cluster.ExampleClientSecret},
			})
			return
		}
		http.NotFound(w, r)
	}))
	defer portal.Close()

	args := []string{"register", "--portal-url", portal.URL, "--join-token", cluster.ExampleJoinToken, "--name", "pp-private"}
	t.Run("RejectBeforeIssue", func(t *testing.T) {
		path := newCredentialPath(t)
		require.NoError(t, os.WriteFile(path, []byte("prior"), fs.ModeSecretFile))
		link := path + ".link"
		require.NoError(t, os.Symlink(path, link))
		before := calls.Load()
		for _, extra := range [][]string{nil, {"--credentials-file", path}, {"--credentials-file", link}, {"--credentials-file", "-"}} {
			_, err := RunWithTestContext(ClusterRegisterCommand, append(args, extra...))
			require.Error(t, err)
		}
		assert.Equal(t, before, calls.Load())
		assert.Equal(t, "prior", readPrivateOutput(t, path))
	})
	for _, format := range []string{"", "--json", "--md", "--csv", "--tsv"} {
		t.Run("Format"+format, func(t *testing.T) {
			path := newCredentialPath(t)
			cmd := append(args, "--credentials-file", path)
			if format != "" {
				cmd = append(cmd, format)
			}
			messages := captureResetLog(t)
			out, err := RunWithTestContext(ClusterRegisterCommand, cmd)
			require.NoError(t, err)
			assert.Contains(t, out, "pp-private")
			private := readPrivateOutput(t, path)
			assert.Equal(t, cluster.ExampleClientSecret, gjson.Get(private, "Secrets.ClientSecret").String())
			assertPrivateSummary(t, out, private)
			assertPrivateSummary(t, messages.String(), private)
		})
	}
	t.Run("AbandonedReservation", func(t *testing.T) {
		path := newCredentialPath(t)
		out, err := reservePrivateOutput(path)
		require.NoError(t, err)
		out.close()
		assert.NoFileExists(t, path)
	})
	t.Run("ReplacedReservation", func(t *testing.T) {
		path := newCredentialPath(t)
		out, err := reservePrivateOutput(path)
		require.NoError(t, err)
		require.NoError(t, os.Rename(path, path+".old"))
		require.NoError(t, os.WriteFile(path, []byte("replacement"), fs.ModeSecretFile))
		err = out.save([]byte(cluster.ExampleClientSecret))
		require.Error(t, err)
		out.close()
		assert.Equal(t, "replacement", readPrivateOutput(t, path))
	})
	t.Run("DryRun", func(t *testing.T) {
		path := newCredentialPath(t)
		out, err := RunWithTestContext(ClusterRegisterCommand, []string{"register", "--dry-run", "--json", "--name", "pp-private", "--credentials-file", path, "--portal-url", "https://example.org/?token=fixture-token", "--advertise-url", "https://node:fixture-password@example.org", "--label", "token=fixture-label"})
		require.NoError(t, err)
		assert.NotContains(t, out, "fixture-")
		assert.NoFileExists(t, path)
	})
}
