package api

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/http/header"
)

const backupLibraryURL = "/api/v1/backup/library.zip"

func TestGetLibraryBackup(t *testing.T) {
	app, router, conf := NewApiTest()
	prepareConfigOptionsSuccessTest(t, conf)
	setDownloadSettings(t, true, false, false)
	conf.Options().DisableBackups = false
	conf.Options().OriginalsPath = t.TempDir()
	conf.Options().SidecarPath = t.TempDir()
	require.NoError(t, os.MkdirAll(conf.TempPath(), 0700))
	GetLibraryBackup(router)
	token := AuthenticateAdmin(app, router)
	require.NotEmpty(t, token)

	const validBody = `{"password":"sample secret with spaces 🔑"}`
	const endpoint = "https://example.org" + backupLibraryURL
	send := func(method, url, auth, body, peer string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, url, strings.NewReader(body))
		r.RemoteAddr = peer
		r.Header.Set(header.ContentType, "application/json")
		if auth != "" {
			header.SetAuthorization(r, auth)
		}
		response := httptest.NewRecorder()
		app.ServeHTTP(response, r)
		return response
	}
	request := func(method, auth string) *httptest.ResponseRecorder {
		return send(method, endpoint, auth, validBody, "192.0.2.1:12345")
	}
	t.Run("EncryptedOnly", func(t *testing.T) {
		assert.Equal(t, http.StatusNotFound, request(http.MethodGet, token).Code)
		for _, body := range []string{"", "{}", `{"password":false}`, `{"password":"short"}`, validBody + "{}", `{"password":"               "}`, `{"password":"test-password","path":"custom"}`} {
			r := send(http.MethodPost, endpoint, token, body, "192.0.2.1:12345")
			assert.Equal(t, http.StatusBadRequest, r.Code)
			assert.Empty(t, r.Header().Get(header.ContentDisposition))
		}
		r := send(http.MethodPost, endpoint, token, validBody+strings.Repeat(" ", 2048), "192.0.2.1:12345")
		assert.Equal(t, http.StatusRequestEntityTooLarge, r.Code)
	})
	t.Run("OptionalPrivateRecords", func(t *testing.T) {
		const opted = `{"password":"sample secret with spaces 🔑","include_brand_records":true}`
		r := send(http.MethodPost, endpoint, token, opted, "192.0.2.1:12345")
		require.Equal(t, http.StatusOK, r.Code)
		require.NotContains(t, r.Body.String(), "brands.jsonl")
		require.NotContains(t, r.Body.String(), "campaigns.jsonl")
		require.Equal(t, header.CacheControlNoStore, r.Header().Get(header.CacheControl))
		invalid := strings.Replace(opted, ":true", `:"yes"`, 1)
		require.Equal(t, http.StatusBadRequest, send(http.MethodPost, endpoint, token, invalid, "192.0.2.1:12345").Code)
		require.NotEqual(t, http.StatusOK, send(http.MethodPost, endpoint, "", opted, "192.0.2.1:12345").Code)
	})
	t.Run("Transport", func(t *testing.T) {
		old := *conf.Options()
		t.Cleanup(func() { *conf.Options() = old })
		t.Setenv("BRANDPRISM_LOOPBACK_GATEWAY", "192.168.16.1")
		conf.Options().SiteUrl = "http://localhost:2342/"
		conf.Options().TrustedProxies = []string{header.CidrDockerInternal}
		for _, tc := range []struct {
			host, peer string
			status     int
		}{
			{"localhost:2342", "127.0.0.1:80", http.StatusOK},
			{"[::1]:2342", "[::1]:80", http.StatusOK},
			{"127.0.0.1:2342", "192.168.16.1:80", http.StatusOK},
			{"127.0.0.1:2342", "192.168.16.2:80", http.StatusForbidden},
			{"127.0.0.1:2342", "172.18.0.1:80", http.StatusForbidden},
			{"localhost:2342", "192.0.2.1:80", http.StatusForbidden},
			{"example.org", "127.0.0.1:80", http.StatusForbidden},
			{"example.org", "172.18.0.1:80", http.StatusForbidden},
		} {
			r := send(http.MethodHead, "http://"+tc.host+backupLibraryURL, token, "", tc.peer)
			assert.Equal(t, tc.status, r.Code, tc.host)
		}
		conf.Options().SiteUrl = "https://example.org/"
		r := send(http.MethodPost, "http://localhost:2342"+backupLibraryURL, token, validBody, "192.168.16.1:80")
		assert.Equal(t, http.StatusForbidden, r.Code)
		for peer, status := range map[string]int{"172.18.0.1:80": http.StatusOK, "192.0.2.1:80": http.StatusForbidden} {
			req := httptest.NewRequest(http.MethodHead, "http://example.org"+backupLibraryURL, nil)
			req.RemoteAddr = peer
			req.Header.Set(header.XForwardedProto, "https")
			header.SetAuthorization(req, token)
			resp := httptest.NewRecorder()
			app.ServeHTTP(resp, req)
			assert.Equal(t, status, resp.Code)
		}
	})
	t.Run("PasswordValidation", func(t *testing.T) {
		for _, pass := range []string{strings.Repeat("🔑", 11), strings.Repeat("x", 129), strings.Repeat(" ", 12), "sample passphrase\n", "sample passphrase\u0085"} {
			body, err := json.Marshal(libraryBackupRequest{Password: pass})
			require.NoError(t, err)
			r := send(http.MethodPost, endpoint, token, string(body), "192.0.2.1:12345")
			assert.Equal(t, http.StatusBadRequest, r.Code)
			assert.NotContains(t, r.Body.String(), pass)
		}
		assert.True(t, validLibraryBackupPassword(strings.Repeat("🔑", 12)))
		assert.True(t, validLibraryBackupPassword(strings.Repeat("雪", 128)))
	})

	t.Run("Anonymous", func(t *testing.T) {
		for _, method := range []string{http.MethodPost, http.MethodHead} {
			r := request(method, "")
			assert.Equal(t, http.StatusUnauthorized, r.Code)
			assert.Equal(t, header.CacheControlNoStore, r.Header().Get(header.CacheControl))
		}
	})
	t.Run("RestrictedSessions", func(t *testing.T) {
		for _, s := range []*entity.Session{
			entity.NewSession(3600, 0).SetUser(entity.UserFixtures.Pointer("bob")).SetGrantType(authn.GrantPassword),
			entity.NewSession(3600, 0).SetUser(entity.UserFixtures.Pointer("alice")).SetGrantType(authn.GrantPassword).SetScope("config photos"),
			entity.NewSession(3600, 0).SetUser(entity.UserFixtures.Pointer("alice")).SetGrantType(authn.GrantAuthorizationCode).SetProvider(authn.ProviderOAuthApp),
			entity.NewClientSession("backup-test", 3600, "*", authn.GrantPassword, entity.UserFixtures.Pointer("alice")),
			entity.NewClientSession("backup-test", 3600, "*", authn.GrantClientCredentials, nil),
		} {
			require.NoError(t, s.Create())
			t.Cleanup(func() { _ = s.Delete() })
			r := request(http.MethodPost, s.AuthToken())
			assert.Equal(t, http.StatusForbidden, r.Code)
			assert.Empty(t, r.Header().Get(header.ContentDisposition))
		}
	})
	t.Run("OIDCAdministrator", func(t *testing.T) {
		s := entity.NewSession(3600, 0).SetUser(entity.UserFixtures.Pointer("alice")).SetGrantType(authn.GrantAuthorizationCode).SetProvider(authn.ProviderOIDC)
		require.NoError(t, s.Create())
		t.Cleanup(func() { _ = s.Delete() })
		assert.Equal(t, http.StatusOK, request(http.MethodHead, s.AuthToken()).Code)
	})
	for name, disable := range map[string]func(){
		"Public":     func() { conf.Options().Public = true },
		"PublicMode": func() { conf.Options().AuthMode = config.AuthModePublic },
		"Demo":       func() { conf.Options().Demo = true },
		"NoSettings": func() { conf.Options().DisableSettings = true },
		"NoBackups":  func() { conf.Options().DisableBackups = true },
	} {
		t.Run(name, func(t *testing.T) {
			opts := *conf.Options()
			t.Cleanup(func() { *conf.Options() = opts })
			disable()
			assert.Equal(t, http.StatusForbidden, request(http.MethodPost, token).Code)
		})
	}
	t.Run("DownloadsDisabled", func(t *testing.T) {
		setDownloadSettings(t, true, true, true)
		assert.Equal(t, http.StatusForbidden, request(http.MethodPost, token).Code)
	})
	t.Run("NoCustomPaths", func(t *testing.T) {
		r := send(http.MethodPost, endpoint+"?path=custom", token, validBody, "192.0.2.1:12345")
		assert.Equal(t, http.StatusBadRequest, r.Code)
	})
	t.Run("AlreadyRunning", func(t *testing.T) {
		require.NoError(t, libraryBackup.Start())
		t.Cleanup(libraryBackup.Stop)
		for _, method := range []string{http.MethodHead, http.MethodPost} {
			assert.Equal(t, http.StatusConflict, request(method, token).Code)
		}
	})
	t.Run("BuildFailure", func(t *testing.T) {
		path := conf.Options().OriginalsPath
		t.Cleanup(func() { conf.Options().OriginalsPath = path })
		conf.Options().OriginalsPath = filepath.Join(path, "missing-originals")
		r := request(http.MethodPost, token)
		assert.Equal(t, http.StatusInternalServerError, r.Code)
		assert.Empty(t, r.Header().Get(header.ContentDisposition))
		assert.NotContains(t, r.Body.String(), path)
		assert.False(t, libraryBackup.Running())
	})
	t.Run("Administrator", func(t *testing.T) {
		require.NoError(t, os.WriteFile(filepath.Join(conf.OriginalsPath(), "sample.jpg"), []byte("test-media"), 0600))
		head := request(http.MethodHead, token)
		require.Equal(t, http.StatusOK, head.Code)
		assert.Empty(t, head.Body.Bytes())
		r := request(http.MethodPost, token)
		require.Equal(t, http.StatusOK, r.Code)
		assert.Equal(t, "application/zip", r.Header().Get(header.ContentType))
		assert.Equal(t, header.CacheControlNoStore, r.Header().Get(header.CacheControl))
		assert.Equal(t, strconv.Itoa(r.Body.Len()), r.Header().Get(header.ContentLength))
		assert.Regexp(t, `^attachment; filename="BrandPrism-library-\d{4}-\d{2}-\d{2}\.zip"$`, r.Header().Get(header.ContentDisposition))
		archive, err := zip.NewReader(bytes.NewReader(r.Body.Bytes()), int64(r.Body.Len()))
		require.NoError(t, err)
		require.Len(t, archive.File, 1)
		assert.Equal(t, "BrandPrism-library.zip", archive.File[0].Name)
		assert.NotZero(t, archive.File[0].Flags&1)
		assert.NotContains(t, r.Body.String(), "test-media")
		assert.NotContains(t, r.Body.String(), "sample.jpg")
		assert.NotContains(t, r.Body.String(), "sample secret with spaces")
		assert.False(t, libraryBackup.Running())
	})
}
