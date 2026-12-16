package server

import (
	"fmt"
	"net/http"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/photoprism/photoprism/pkg/clean"
	"github.com/photoprism/photoprism/pkg/txt/clip"
	"github.com/sirupsen/logrus"
)

// Recovery returns a middleware that recovers from any panics and writes a 500 if there was one.
func Recovery() gin.HandlerFunc {
	return func(c *gin.Context) {
		defer func() {
			if recover() != nil {
				// Recovered values may contain credentials or invoke arbitrary formatting methods.
				if log.IsLevelEnabled(logrus.DebugLevel) {
					log.Debugf("server: recovered panic (%s)\n%s", requestSummary(c), stack(3))
				}
				c.AbortWithStatus(http.StatusInternalServerError)
			}
		}()
		c.Next()
	}
}

// requestSummary returns only the registered route template. Even ordinary
// client headers, methods and proxy addresses can carry private values.
func requestSummary(c *gin.Context) string {
	if c == nil || c.FullPath() == "" {
		return "?"
	}
	return clean.LogQuote(clip.Bytes(c.FullPath(), 128))
}

// stack records bounded frame locations only. Never read source files or dump arguments.
func stack(skip int) string {
	const maxFrames = 24
	var trace strings.Builder
	for i := skip; i < skip+maxFrames; i++ {
		_, file, line, ok := runtime.Caller(i)
		if !ok {
			break
		}
		fmt.Fprintf(&trace, "%s:%d\n", filepath.Base(file), line)
	}
	return trace.String()
}
