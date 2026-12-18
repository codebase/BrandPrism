package api

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"golang.org/x/oauth2"
	"golang.org/x/time/rate"

	"github.com/photoprism/photoprism/internal/auth/social"
	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/internal/event"
	"github.com/photoprism/photoprism/internal/server/limiter"
	"github.com/photoprism/photoprism/pkg/log/status"
)

const (
	socialTTL      = 5 * time.Minute
	socialMaxFlows = 1024
)

var socialIDs = []string{"google", "microsoft", "github"}

type socialClient interface {
	AuthURL(state, nonce, verifier string) string
	Exchange(context.Context, string, string, string) (social.Identity, error)
}

// socialFlow is a single step. After the code exchange, keep only a digest of
// the verified identity. No upstream token, profile or password goes into this cache.
type socialFlow struct {
	provider, step  string
	nonce, verifier string
	digest, uid     string
	accountUID      string
	testSession     string
	cookieHash      [32]byte
	expires         time.Time
}

// Each workspace has its own server. Losing an in-flight login on restart is
// intentional. A deployment with multiple replicas must route a flow to one instance.
type socialServer struct {
	origin, host, login, base string
	secure                    bool
	// Always take cfgMu before mu. Never hold either across a provider request.
	cfgMu       sync.RWMutex
	clients     map[string]socialClient
	managed     map[string]bool
	local       map[string]socialSetting
	revision    map[string]uint64
	store       socialStore
	hosted      bool
	storeFailed bool
	starts      *limiter.Limit
	mu          sync.Mutex
	flows       map[string]socialFlow
}

// newSocialServer loads local settings only for providers the operator does not manage.
func newSocialServer(conf *config.Config) *socialServer {
	site, err := url.Parse(conf.SiteUrl())
	if err != nil || site.Host == "" || site.User != nil {
		return &socialServer{}
	}
	s := &socialServer{
		origin: site.Scheme + "://" + site.Host, host: site.Host, secure: site.Scheme == "https",
		login: conf.FrontendUri("/login"), base: conf.ApiUri() + "/auth/",
		clients: make(map[string]socialClient), flows: make(map[string]socialFlow),
		managed: make(map[string]bool), revision: make(map[string]uint64),
		store:  socialStore{dir: filepath.Join(conf.KeysPath(), "sign-in")},
		starts: limiter.NewLimit(rate.Every(3*time.Second), 30),
	}
	if !s.hosted {
		if err := s.loadSettings(); err != nil {
			s.storeFailed = true
			event.AuditWarn([]string{"social login", "check encrypted provider settings", status.Disabled})
		}
	}
	for _, id := range socialIDs {
		cfg := social.Config{ID: id}

		if !s.managed[id] {
			key := "BRANDPRISM_" + strings.ToUpper(id) + "_"
			cfg.ClientID = strings.TrimSpace(os.Getenv(key + "CLIENT_ID"))
			if id == "microsoft" {
				cfg.Tenant = strings.TrimSpace(os.Getenv(key + "TENANT_ID"))
			}
			if os.Getenv(key+"CLIENT_ID") == "" && cfg.Tenant == "" && os.Getenv(key+"CLIENT_SECRET") == "" && os.Getenv(key+"CLIENT_SECRET_FILE") == "" {
				if entry := s.local[id]; entry.Enabled && entry.client != nil {
					s.clients[id] = entry.client
				}
				continue
			}
			s.managed[id] = true
			cfg.ClientSecret = socialSecret(key + "CLIENT_SECRET")
		}
		cfg.RedirectURL = s.callbackURL(id)
		client, err := social.New(cfg)
		if err != nil {
			event.AuditWarn([]string{"social login", id, "check provider settings", status.Disabled})
			continue
		}
		s.clients[id] = client
	}
	return s
}

// Accept mounted secrets without adding them to the public configuration or
// the persisted options file. A broken mount never falls back to a stale value.
func socialSecret(key string) string {
	value, path := os.Getenv(key), os.Getenv(key+"_FILE")
	if path == "" {
		return strings.TrimSpace(value)
	}
	if value != "" || !filepath.IsAbs(path) {
		return ""
	}
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	if info, statErr := f.Stat(); statErr != nil || !info.Mode().IsRegular() {
		return ""
	}
	b, err := io.ReadAll(io.LimitReader(f, 4097))
	if err != nil || len(b) > 4096 {
		return ""
	}
	return strings.TrimSpace(string(b))
}

func (s *socialServer) cookie(provider, value string, age int) *http.Cookie {
	// On HTTP loopback, the callback and the signed-in account confirmation
	// live in sibling paths under the same installation's auth prefix.
	name, path := "bp-login-"+provider, s.base
	if s.secure {
		// Forbid domain cookies from sibling workspaces.
		name, path = "__Host-"+name, "/"
	}
	return &http.Cookie{Name: name, Value: value, MaxAge: age, Secure: s.secure, HttpOnly: true, Path: path, SameSite: http.SameSiteLaxMode}
}

// socialChallenge carries the bindings of an admitted flow to the initiating handler.
type socialChallenge struct {
	state, nonce, verifier string
}

// issue pairs a public, random flow ID with a distinct HttpOnly browser secret.
// Only the digest of the secret is held in memory. Rotate both after exchange.
func (s *socialServer) issue(c *gin.Context, f socialFlow) *socialChallenge {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	for id, old := range s.flows {
		if !now.Before(old.expires) {
			delete(s.flows, id)
		}
	}
	if len(s.flows) >= socialMaxFlows {
		return nil
	}

	key, secret := oauth2.GenerateVerifier(), oauth2.GenerateVerifier()
	if f.step == "callback" {
		f.nonce, f.verifier = oauth2.GenerateVerifier(), oauth2.GenerateVerifier()
	}
	f.cookieHash = sha256.Sum256([]byte(secret))
	f.expires = now.Add(socialTTL)
	s.flows[key] = f
	http.SetCookie(c.Writer, s.cookie(f.provider, secret, int(socialTTL/time.Second)))
	return &socialChallenge{state: key, nonce: f.nonce, verifier: f.verifier}
}

// take consumes a valid, browser-bound challenge exactly once, before any I/O.
func (s *socialServer) take(c *gin.Context, key, step string) (socialFlow, bool) {
	cookie := s.cookie(c.Param("provider"), "", -1)
	secret, err := c.Request.Cookie(cookie.Name)
	if err != nil || len(key) != 43 || len(secret.Value) != 43 {
		return socialFlow{}, false
	}
	hash := sha256.Sum256([]byte(secret.Value))
	s.mu.Lock()
	defer s.mu.Unlock()
	f, ok := s.flows[key]
	if !ok || f.provider != c.Param("provider") || f.step != step || subtle.ConstantTimeCompare(f.cookieHash[:], hash[:]) != 1 {
		return socialFlow{}, false
	}
	delete(s.flows, key)
	http.SetCookie(c.Writer, cookie)
	if !time.Now().Before(f.expires) {
		return socialFlow{}, false
	}
	return f, true
}
