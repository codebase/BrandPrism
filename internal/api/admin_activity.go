package api

import (
	"net/http"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/photoprism/photoprism/internal/event"
)

// accessRecord deliberately omits browser data, failure messages, IPs, and unverified usernames.
type accessRecord struct {
	When    time.Time `json:"when"`
	Action  string    `json:"action"`
	Account string    `json:"account,omitempty"`
	Method  string    `json:"method,omitempty"`
}

type recentAccess struct {
	mu      sync.Mutex
	records []accessRecord
}

var adminAccess recentAccess
var accessSubscription sync.Once

// watchAccountActivity subscribes once per process to the existing sign-in events.
func watchAccountActivity() {
	accessSubscription.Do(func() {
		sub := event.Subscribe("login.info", "login.error")
		go func() {
			for msg := range sub.Receiver {
				realm, _ := msg.Fields["realm"].(string)
				name, _ := msg.Fields["name"].(string)
				switch realm {
				case "google", "microsoft", "github", "local", "oidc", "passkey", "ldap":
				default:
					realm = ""
				}
				if msg.Name == "login.info" {
					adminAccess.add("signed-in", name, realm)
				} else {
					adminAccess.add("denied", "", realm)
				}
			}
		}()
	})
}

// add bounds retention regardless of how many login attempts arrive.
func (a *recentAccess) add(action, name, method string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if len(a.records) >= 100 {
		a.records = a.records[1:]
	}
	a.records = append(a.records, accessRecord{time.Now().UTC(), action, name, method})
}

// list returns a snapshot with the most recent event first.
func (a *recentAccess) list() []accessRecord {
	a.mu.Lock()
	defer a.mu.Unlock()
	out := make([]accessRecord, len(a.records))
	for i, r := range a.records {
		out[len(out)-1-i] = r
	}
	return out
}

// adminActivity returns recent security events without reading arbitrary server logs.
// @Summary View the last 100 sign-in and member events since startup
// @Tags Administration
// @Router /api/v1/admin/activity [get]
func adminActivity(c *gin.Context) {
	if interactiveAccount(c, true) == nil {
		return
	}
	c.JSON(http.StatusOK, adminAccess.list())
}
