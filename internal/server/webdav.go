package server

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/sirupsen/logrus"
	"golang.org/x/net/webdav"

	"github.com/photoprism/photoprism/internal/api"
	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/internal/event"
	"github.com/photoprism/photoprism/internal/mutex"
	"github.com/photoprism/photoprism/internal/workers/auto"
	"github.com/photoprism/photoprism/pkg/clean"
	"github.com/photoprism/photoprism/pkg/fs"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/txt"
)

// WebDAVHandler wraps the http request handler so that it can be customized.
var WebDAVHandler = func(c *gin.Context, router *gin.RouterGroup, srv *webdav.Handler) {
	ServeWebDAV(c.Writer, c.Request, srv)
}

// WebDAV handles requests to the "/originals" and "/import" endpoints.
func WebDAV(dir string, router *gin.RouterGroup, conf *config.Config) {
	if router == nil {
		log.Error("webdav: router is nil")
		return
	}

	if conf == nil {
		log.Error("webdav: conf is nil")
		return
	}

	// Native file system restricted to a specific directory.
	fileSystem := newWebDAVFileSystem(dir)
	lockSystem := mutex.WebDAV(dir)

	// Request logger function.
	loggerFunc := func(request *http.Request, err error) {
		if err != nil {
			// Reported on the console-only system log, which is the operator's channel:
			// x/net/webdav renders absolute local paths into these messages.
			switch {
			case request.Method == header.MethodMkcol && errors.Is(err, os.ErrExist):
				// MKCOL on an existing collection is a benign probe: sync clients such as
				// PhotoSync test for a directory before creating it — expected, not a failure.
				event.SystemDebug([]string{"webdav", "collection %s already exists"}, clean.Log(request.URL.String()))
			case WebDAVWriteMethod(request.Method):
				event.SystemError([]string{"webdav", "%s in %s %s"}, clean.ErrorFull(err), clean.Log(request.Method), clean.Log(request.URL.String()))
			default:
				event.SystemDebug([]string{"webdav", "%s in %s %s"}, clean.ErrorFull(err), clean.Log(request.Method), clean.Log(request.URL.String()))
			}
		} else {
			switch request.Method {
			case header.MethodPut, header.MethodMkcol, header.MethodDelete, header.MethodMove, header.MethodCopy, header.MethodProppatch:
				log.Infof("webdav: %s %s", clean.Log(request.Method), clean.Log(request.URL.String()))

				if router.BasePath() == conf.BaseUri(WebDAVOriginals) {
					auto.ShouldIndex()
				} else if router.BasePath() == conf.BaseUri(WebDAVImport) {
					auto.ShouldImport()
				}
			default:
				log.Tracef("webdav: %s %s", clean.Log(request.Method), clean.Log(request.URL.String()))
			}
		}
	}

	// Create WebDAV request handler.
	srv := &webdav.Handler{
		Prefix:     router.BasePath(),
		FileSystem: fileSystem,
		LockSystem: lockSystem,
		Logger:     loggerFunc,
	}

	// Wrap handler to check quota and permissions.
	handlerFunc := func(c *gin.Context) {
		// PATCH is intentionally not supported by the x/net/webdav handler in
		// PhotoPrism and must return 405 instead of a generic 400 response.
		if c.Request.Method == header.MethodPatch {
			c.AbortWithStatus(http.StatusMethodNotAllowed)
			return
		}

		// Refuse a separator in the name before anything is created, renamed, or copied.
		if WebDAVSeparatorInName(c.Request) {
			// Console-only: the refusal returns before the handler's own logger.
			event.SystemWarn([]string{"webdav", "%s %s contains a path separator"}, clean.Log(c.Request.Method), clean.Log(c.Request.URL.String()))
			c.AbortWithStatus(http.StatusBadRequest)

			return
		}

		// Abort PUT and COPY requests if there
		// is not enough free storage to upload new files.
		switch c.Request.Method {
		case header.MethodPut, header.MethodCopy:
			if conf.InsufficientStorage() {
				c.AbortWithStatus(http.StatusInsufficientStorage)
				return
			}
		}

		// Bound an uploaded file to the configured originals size limit, when set. A declared
		// length over the limit is refused before staging. Other bodies are bounded while read.
		if c.Request.Method == header.MethodPut {
			if limit := conf.OriginalsLimitBytes(); limit > 0 {
				if c.Request.ContentLength > limit {
					// Console-only: the refusal returns before the handler's own logger.
					event.SystemWarn([]string{"webdav", "%s %s exceeds the originals limit"}, clean.Log(c.Request.Method), clean.Log(c.Request.URL.String()))
					c.AbortWithStatus(http.StatusRequestEntityTooLarge)

					return
				}

				api.LimitRequestBodyBytes(c, limit)
			}
			body := &webDAVPutBody{
				ReadCloser: c.Request.Body,
				length:     c.Request.ContentLength,
				mtime:      txt.Int64(c.Request.Header.Get(header.XModTime)),
				favorite:   c.Request.Header.Get(header.XFavorite) == "1" && canWriteManagedFiles(c.Request.Context()),
			}
			c.Request = c.Request.WithContext(context.WithValue(c.Request.Context(), webDAVPutKey{}, body))
			c.Request.Body = body
		}

		// Bound the XML bodies the metadata methods parse into memory. A declared length over the
		// bound is refused outright; anything else is bounded as it is read, so a body of unknown
		// length is still accepted.
		switch c.Request.Method {
		case header.MethodLock, header.MethodPropfind, header.MethodProppatch:
			if c.Request.ContentLength > api.MaxWebDAVMetadataRequestBytes {
				// Reported on the console-only system log, since the refusal returns before the
				// handler's own logger runs, and at the level that logger gives the method.
				level := logrus.DebugLevel

				if WebDAVWriteMethod(c.Request.Method) {
					level = logrus.WarnLevel
				}

				event.System(level, []string{"webdav", "%s %s exceeds the metadata limit"}, clean.Log(c.Request.Method), clean.Log(c.Request.URL.String()))
				c.AbortWithStatus(http.StatusRequestEntityTooLarge)

				return
			}

			api.LimitRequestBodyBytes(c, api.MaxWebDAVMetadataRequestBytes)
		}

		// Clamp the requested LOCK lifetime so a client cannot mint infinite or
		// excessively long-lived locks; the lock system enforces the same cap.
		WebDAVClampLockTimeout(c.Request)

		// Invoke handler callback.
		WebDAVHandler(c, router, srv)
	}

	// handleRead registers WebDAV methods used for browsing and downloading.
	handleRead := func(path string, h func(*gin.Context)) {
		router.Handle(header.MethodHead, path, h)
		router.Handle(header.MethodGet, path, h)
		router.Handle(header.MethodPost, path, h)
		router.Handle(header.MethodOptions, path, h)
		router.Handle(header.MethodPropfind, path, h)
	}

	// handleWrite registers WebDAV methods to may modify the file system.
	handleWrite := func(path string, h func(*gin.Context)) {
		router.Handle(header.MethodPut, path, h)
		router.Handle(header.MethodDelete, path, h)
		router.Handle(header.MethodMkcol, path, h)
		router.Handle(header.MethodCopy, path, h)
		router.Handle(header.MethodMove, path, h)
		router.Handle(header.MethodLock, path, h)
		router.Handle(header.MethodUnlock, path, h)
		router.Handle(header.MethodProppatch, path, h)
	}

	// handleUnsupported registers methods that should always return 405.
	handleUnsupported := func(path string, h func(*gin.Context)) {
		router.Handle(header.MethodPatch, path, h)
	}

	// Register both base and wildcard routes to avoid automatic slash redirects
	// on collection roots such as "/originals" and "/import".
	for _, route := range []string{"", "/*path"} {
		handleRead(route, handlerFunc)
		handleUnsupported(route, func(c *gin.Context) {
			c.AbortWithStatus(http.StatusMethodNotAllowed)
		})

		// Only supported with read-only mode disabled.
		if conf.ReadOnly() {
			handleWrite(route, func(c *gin.Context) {
				c.AbortWithStatus(http.StatusMethodNotAllowed)
			})
		} else {
			handleWrite(route, handlerFunc)
		}
	}
}

// WebDAVSeparatorInName reports whether a request would create, rename, or copy a name holding
// a backslash. Refuse it rather than normalizing it: the upstream handler treats the character
// as ordinary, so any rewrite here would name a different file than the one it opens.
func WebDAVSeparatorInName(request *http.Request) bool {
	switch request.Method {
	case header.MethodPut, header.MethodMkcol:
		return strings.Contains(request.URL.Path, "\\")
	case header.MethodMove, header.MethodCopy:
		// The destination is a URL, so compare the decoded path the handler will resolve.
		u, err := url.Parse(request.Header.Get("Destination"))
		return err == nil && strings.Contains(u.Path, "\\")
	}

	return false
}

// WebDAVClampLockTimeout rewrites the LOCK "Timeout" request header so the lock the
// upstream handler grants — and the lifetime it reports back — cannot exceed
// mutex.WebDAVMaxLockLifetime. Clamping the header keeps the granted timeout the client
// sees consistent with what is actually enforced, so conformant clients refresh in time.
func WebDAVClampLockTimeout(request *http.Request) {
	if request == nil || request.Method != header.MethodLock {
		return
	}

	// A negative cap disables clamping (infinite locks allowed).
	maxLifetime := mutex.WebDAVMaxLockLifetime
	if maxLifetime < 0 {
		return
	}

	// The upstream handler parses only the first comma-separated timeout value.
	first := request.Header.Get(header.Timeout)
	if i := strings.IndexByte(first, ','); i >= 0 {
		first = first[:i]
	}
	first = strings.TrimSpace(first)

	maxSeconds := int64(maxLifetime / time.Second)
	capped := fmt.Sprintf("Second-%d", maxSeconds)

	switch {
	case first == "" || strings.EqualFold(first, "Infinite"):
		// Absent or infinite request: grant the capped lifetime instead.
		request.Header.Set(header.Timeout, capped)
	case strings.HasPrefix(first, "Second-"):
		// Numeric request: clamp only when it exceeds the cap, leave malformed
		// values untouched so the upstream handler still rejects them.
		if n, err := strconv.ParseInt(first[len("Second-"):], 10, 64); err == nil && n > maxSeconds {
			request.Header.Set(header.Timeout, capped)
		}
	}
}

// WebDAVFileName determines the name and path of an uploaded file and returns its name if it exists.
func WebDAVFileName(request *http.Request, router *gin.RouterGroup, conf *config.Config) (fileName string) {
	// Check if this is a PUT request, as used for file uploads.
	if request.Method != header.MethodPut {
		return ""
	}

	basePath := router.BasePath()

	// Determine the absolute file path based on the request URL and the configuration.
	switch basePath {
	case conf.BaseUri(WebDAVOriginals):
		// Resolve the requested path safely under OriginalsPath.
		rel := strings.TrimPrefix(request.URL.Path, basePath)
		// Make relative if a leading slash remains after trimming the base.
		rel = strings.TrimLeft(rel, "/\\")
		if name, err := joinUnderBase(conf.OriginalsPath(), rel); err == nil {
			fileName = name
		} else {
			return ""
		}
	case conf.BaseUri(WebDAVImport):
		// Resolve the requested path safely under ImportPath.
		rel := strings.TrimPrefix(request.URL.Path, basePath)
		rel = strings.TrimLeft(rel, "/\\")
		if name, err := joinUnderBase(conf.ImportPath(), rel); err == nil {
			fileName = name
		} else {
			return ""
		}
	default:
		return ""
	}

	// Check if the file actually exists and return an empty string otherwise.
	if !fs.FileExists(fileName) {
		return ""
	}

	return fileName
}

// joinUnderBase resolves a relative request name under baseDir using the shared
// safe-join, so WebDAV uploads cannot escape the originals or import directory.
// Absolute paths, Windows-style volume names, drive-letter prefixes, and
// parent-directory traversal are rejected, with containment verified via
// filepath.Rel rather than a string prefix.
func joinUnderBase(baseDir, rel string) (string, error) {
	return fs.SafeJoin(baseDir, rel)
}

// webDAVStagePrefix reserves temporary upload names within the mount.
const webDAVStagePrefix = ".bp-dav-"

type webDAVPutKey struct{}

// webDAVPutBody tracks whether the bounded request body reached a clean EOF.
type webDAVPutBody struct {
	io.ReadCloser
	length   int64
	mtime    int64
	favorite bool
	read     int64
	complete bool
}

// Read tracks body completion before the WebDAV handler closes its destination.
func (b *webDAVPutBody) Read(buf []byte) (n int, err error) {
	n, err = b.ReadCloser.Read(buf)
	b.read += int64(n)
	b.complete = err == io.EOF && (b.length < 0 || b.read == b.length)
	return n, err
}

// webDAVStagedPut publishes a completed PUT while the WebDAV handler still owns its lock.
type webDAVStagedPut struct {
	webdav.File
	parent     *os.Root
	name, temp string
	body       *webDAVPutBody
}

// newWebDAVPut stages the body alongside the destination in a pinned directory.
func newWebDAVPut(root *os.Root, local string, perm os.FileMode, body *webDAVPutBody) (*webDAVStagedPut, error) {
	parent, err := root.OpenRoot(filepath.Dir(local))
	if err != nil {
		return nil, err
	}
	name := filepath.Base(local)
	if info, statErr := parent.Lstat(name); statErr == nil {
		if !info.Mode().IsRegular() || info.Mode().Perm()&0o222 == 0 {
			_ = parent.Close()
			return nil, os.ErrPermission
		}
		perm &= info.Mode().Perm()
	} else if !os.IsNotExist(statErr) {
		_ = parent.Close()
		return nil, statErr
	}
	temp := webDAVStagePrefix + rand.Text() + fs.ExtTmp
	f, err := parent.OpenFile(temp, os.O_CREATE|os.O_RDWR|os.O_EXCL, perm.Perm())
	if err != nil {
		_ = parent.Close()
		return nil, err
	}
	return &webDAVStagedPut{File: f, parent: parent, name: name, temp: temp, body: body}, nil
}

// Close publishes a complete body and removes only this request's own temporary file on failure.
func (u *webDAVStagedPut) Close() (err error) {
	defer u.parent.Close()
	info, statErr := u.File.Stat()
	err = errors.Join(statErr, u.File.Close())
	staged, lookupErr := u.parent.Lstat(u.temp)
	if lookupErr != nil || statErr != nil || !os.SameFile(info, staged) {
		return errors.Join(err, lookupErr, os.ErrPermission)
	}
	defer func() {
		if err != nil {
			err = errors.Join(err, u.parent.Remove(u.temp))
		}
	}()
	if err != nil {
		return err
	}
	if !u.body.complete || u.body.read != info.Size() {
		return io.ErrUnexpectedEOF
	}
	if u.body.mtime > 0 {
		WebDAVSetFileMtime(u.parent, u.temp, u.body.mtime)
	}
	if err = u.parent.Rename(u.temp, u.name); err != nil {
		return err
	}
	if u.body.favorite {
		WebDAVSetFavoriteFlag(u.parent, u.name)
	}
	return nil
}

// WebDAVSetFavoriteFlag creates a new sidecar without replacing existing metadata.
func WebDAVSetFavoriteFlag(parent *os.Root, name string) {
	yamlName := fs.BasePrefix(name, false) + fs.ExtYml
	if fs.HasReservedComponent(yamlName) {
		return
	}
	sidecar, err := parent.OpenFile(yamlName, os.O_CREATE|os.O_EXCL|os.O_WRONLY, fs.ModeConfigFile)
	if errors.Is(err, os.ErrExist) {
		log.Warnf("webdav: %s already exists", clean.Log(yamlName))
		return
	}
	if err == nil {
		_, err = sidecar.WriteString("Favorite: true\n")
		err = errors.Join(err, sidecar.Close())
		if err != nil {
			err = errors.Join(err, parent.Remove(yamlName))
		}
	}
	if err != nil {
		event.SystemError([]string{"webdav", "%s"}, clean.ErrorFull(err))
		return
	}
	log.Infof("webdav: flagged %s as favorite", clean.Log(name))
}

// WebDAVSetFileMtime sets a valid past modification time on a staged file.
func WebDAVSetFileMtime(parent *os.Root, name string, mtimeUnix int64) {
	if mtime := time.Unix(mtimeUnix, 0); mtimeUnix <= 0 || mtime.IsZero() || time.Now().Before(mtime) {
		log.Warnf("webdav: invalid mtime provided for %s", clean.Log(name))
	} else if err := parent.Chtimes(name, time.Time{}, mtime); err != nil {
		log.Warnf("webdav: failed to set mtime for %s", clean.Log(name))
	}
}
