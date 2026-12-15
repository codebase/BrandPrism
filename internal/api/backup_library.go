package api

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/gin-gonic/gin"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/internal/mutex"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/http/dns"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/i18n"
)

// Limit disk usage to one on-demand archive per server, including slow downloads.
var libraryBackup mutex.Activity

type libraryBackupRequest struct {
	Password            string `json:"password" binding:"required" minLength:"12" maxLength:"128"`
	IncludeBrandRecords bool   `json:"include_brand_records"`
}

// GetLibraryBackup downloads an encrypted archive. HEAD checks availability without reading media.
//
//	@Summary	Download an encrypted ZIP backup of the library
//	@Id			GetLibraryBackup
//	@Tags		Config, Download
//	@Accept		json
//	@Param		request	body	libraryBackupRequest	true	"Archive password"
//	@Produce	application/zip
//	@Success	200						{file}		application/zip
//	@Failure	400,401,403,409,413,429,500	{object}	i18n.Response
//	@Router		/api/v1/backup/library.zip [post]
func GetLibraryBackup(router *gin.RouterGroup) {
	router.HEAD("/backup/library.zip", serveLibraryBackup)
	router.POST("/backup/library.zip", serveLibraryBackup)
}

// Local Docker port forwarding may replace the loopback peer with a trusted
// bridge address. Neither an arbitrary Host nor a forwarded header alone suffices.
func libraryBackupTransport(c *gin.Context, conf *config.Config) bool {
	if sessionCookieSecure(c, conf) {
		return true
	}
	host := (&url.URL{Host: c.Request.Host}).Hostname()
	if !dns.IsLoopbackHost(host) {
		return false
	}
	peer := net.ParseIP(c.RemoteIP())
	return peer.IsLoopback() || (peer.IsPrivate() && dns.IsLoopbackHost(conf.SiteDomain()) &&
		peer.Equal(net.ParseIP(os.Getenv("BRANDPRISM_LOOPBACK_GATEWAY"))))
}

func validLibraryBackupPassword(password string) bool {
	n := utf8.RuneCountInString(password)
	return n >= 12 && n <= 128 && strings.TrimSpace(password) != "" && strings.IndexFunc(password, unicode.IsControl) < 0
}

// An archive can include all private originals, even those outside the current
// search. Require the interactive, unrestricted super-admin session itself.
// In particular, ordinary share links and signed media URLs cannot authorize it.
func authorizeLibraryBackup(c *gin.Context, conf *config.Config) bool {
	if !libraryBackupTransport(c, conf) || conf.AuthMode() != config.AuthModePasswd || conf.Portal() ||
		conf.DisableSettings() || conf.DisableBackups() || !conf.Settings().DownloadEnabled() {
		AbortForbidden(c)
		return false
	}

	s := Auth(c, acl.ResourceConfig, acl.ActionManage)
	if s.Abort(c) {
		return false
	}
	provider := s.GetProvider()
	login := (provider.SupportsPasswordAuthentication() && authn.GrantPassword.Equal(s.GrantType)) ||
		(provider.IsFederatedLogin() && authn.GrantAuthorizationCode.Equal(s.GrantType))
	if !login || !s.IsSuperAdmin() || s.HasScope() || s.HasClient() || s.GetUser().GetBasePath() != "" ||
		!s.Grants(acl.ResourcePhotos, acl.ActionDownload) {
		AbortForbidden(c)
		return false
	}
	return true
}

func serveLibraryBackup(c *gin.Context) {
	c.Header(header.CacheControl, header.CacheControlNoStore)
	c.Header("X-Content-Type-Options", "nosniff")
	conf := get.Config()
	if !authorizeLibraryBackup(c, conf) {
		return
	}
	if c.Request.URL.RawQuery != "" {
		AbortBadRequest(c)
		return
	}
	if c.Request.Method == http.MethodHead {
		if libraryBackup.Running() {
			c.Status(http.StatusConflict)
			return
		}
		c.Status(http.StatusOK)
		return
	}

	body, ok := readRequestBody(c, 2048)
	if !ok {
		return
	}
	var request libraryBackupRequest
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if c.ContentType() != gin.MIMEJSON || !utf8.Valid(body) || !json.Valid(body) ||
		decoder.Decode(&request) != nil || !validLibraryBackupPassword(request.Password) {
		// Never attach decoding errors or request data to logs or responses.
		AbortBadRequest(c)
		return
	}
	if err := libraryBackup.Start(); err != nil {
		Abort(c, http.StatusConflict, i18n.ErrBusy)
		return
	}
	defer libraryBackup.Stop()

	// Finish the ZIP before sending headers. This keeps a failed export from
	// looking like a successful backup and allows the browser to check its size.
	file, err := os.CreateTemp(conf.TempPath(), ".brandprism-library-*")
	if err != nil {
		AbortSaveFailed(c)
		return
	}
	// Unlink immediately where supported, leaving only this private file handle.
	if err = os.Remove(file.Name()); err != nil {
		defer func() { _ = os.Remove(file.Name()) }()
	}
	defer func() { _ = file.Close() }()

	ctx := c.Request.Context()
	if err = writeEncryptedLibraryBackup(ctx, conf, file, request); err != nil || ctx.Err() != nil {
		AbortSaveFailed(c)
		return
	}
	size, err := file.Seek(0, io.SeekCurrent)
	if err != nil || size <= 0 {
		AbortSaveFailed(c)
		return
	}
	// Fail closed if the writer ever returns an unencrypted or partial archive.
	archive, err := zip.NewReader(file, size)
	if err != nil || len(archive.File) != 1 || archive.File[0].Flags&1 == 0 || archive.File[0].Name != "BrandPrism-library.zip" {
		AbortSaveFailed(c)
		return
	}

	// The session may have been revoked while a large archive was prepared.
	if !authorizeLibraryBackup(c, conf) {
		return
	}
	c.Header(header.ContentDisposition, `attachment; filename="BrandPrism-library-`+time.Now().UTC().Format(time.DateOnly)+`.zip"`)
	c.Header(header.ContentType, "application/zip")
	c.Header(header.ContentLength, strconv.FormatInt(size, 10))
	if _, err = io.Copy(c.Writer, io.NewSectionReader(file, 0, size)); err != nil {
		log.Warn("backup: library download interrupted")
	}
}
