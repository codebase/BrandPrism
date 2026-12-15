package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/event"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/rnd"
)

const (
	accountMethods = "/auth/account"
	googleMethod   = accountMethods + "/google"
	adminMembers   = "/workspace/members"
	adminEvents    = "/admin/activity"
)

// administrationBrowser combines the real password and account handlers with an in-memory identity provider.
func administrationBrowser(t *testing.T) *socialAdminBrowser {
	t.Helper()
	for _, key := range []string{"BRANDPRISM_BILLING", "BRANDPRISM_INTERVAL", "BRANDPRISM_EXTRA_GB"} {
		t.Setenv(key, "")
	}
	b := newSocialAdminBrowser(t)
	b.server.clients["google"] = b.provider
	router := b.app.(*gin.Engine).Group("/api/v1")
	Administration(router)
	PrivateMembers(router)
	return b
}

// manage serves same-origin browser requests with fresh session headers like the Vue admin panel.
func (b *socialAdminBrowser) manage(t *testing.T, token, method, path string, input any, cookie *http.Cookie, want int) *httptest.ResponseRecorder {
	t.Helper()
	var body string
	if input != nil {
		payload, err := json.Marshal(input)
		require.NoError(t, err)
		body = string(payload)
	}
	req := httptest.NewRequest(method, b.server.origin+"/api/v1"+path, strings.NewReader(body))
	req.Header.Set(header.Origin, b.server.origin)
	req.Header.Set(header.FetchSite, "same-origin")
	req.Header.Set("Accept", gin.MIMEJSON)
	if input != nil {
		req.Header.Set(header.ContentType, gin.MIMEJSON)
	}
	if token != "" {
		req.Header.Set(header.XAuthToken, token)
	}
	if cookie != nil {
		req.AddCookie(cookie)
	}
	w := httptest.NewRecorder()
	b.app.ServeHTTP(w, req)
	require.Equal(t, want, w.Code, "%s %s", method, path)
	assert.Contains(t, w.Header().Get(header.CacheControl), "no-store")
	assert.NotContains(t, w.Body.String(), accessTestPassword)
	assert.NotContains(t, w.Body.String(), b.provider.subject)
	return w
}

// memberSession opens a new independent local login for a test member.
func (b *socialAdminBrowser) memberSession(t *testing.T, user *entity.User) string {
	t.Helper()
	code, token := accessTestLogin(b.app.(*gin.Engine), user)
	require.Equal(t, http.StatusOK, code)
	require.NotEmpty(t, token)
	deleteSessionOnCleanup(t, token)
	return token
}

// accountChallenge completes the provider redirect without granting a login or linking an account.
func (b *socialAdminBrowser) accountChallenge(t *testing.T, token string) (string, *http.Cookie) {
	t.Helper()
	start := b.manage(t, token, "POST", googleMethod+"/start", gin.H{}, nil, 200)
	dest, err := url.Parse(gjson.GetBytes(start.Body.Bytes(), "url").String())
	require.NoError(t, err)
	require.Equal(t, "identity.example.org", dest.Host)
	state := dest.Query().Get("state")
	require.Len(t, state, 43)
	first := socialCookie(t, start)
	w := b.request(t, "google/callback?state="+state+"&code="+testSocialCode, first, "", nil)
	require.Equal(t, http.StatusSeeOther, w.Code)
	redirect, err := w.Result().Location()
	require.NoError(t, err)
	require.Equal(t, b.conf.FrontendUri("/settings/account"), redirect.Path)
	require.Empty(t, redirect.Host)
	q := redirect.Query()
	require.Len(t, q, 2)
	require.Equal(t, "google", q.Get("connect"))
	challenge := q.Get("challenge")
	require.Len(t, challenge, 43)
	require.NotEqual(t, state, challenge)
	next := socialCookie(t, w)
	require.NotEqual(t, first.Value, next.Value)
	assert.NotContains(t, redirect.String(), next.Value)
	assert.NotContains(t, redirect.String(), token)
	return challenge, next
}

// TestAdministrationAccountLink checks proof of browser, password and initiating session before linking.
func TestAdministrationAccountLink(t *testing.T) {
	b := administrationBrowser(t)
	u := newAccessTestUser(t, acl.RoleContributor.String())
	t.Cleanup(func() { assert.NoError(t, entity.DeleteSocialLinks(u.UserUID)) })
	token := b.memberSession(t, u)
	other := b.memberSession(t, u)
	require.NotEqual(t, token, other)
	linked := func(expected bool) {
		t.Helper()
		w := b.manage(t, token, "GET", accountMethods, nil, nil, 200)
		assert.Equal(t, "google", gjson.GetBytes(w.Body.Bytes(), "methods.0.id").String())
		assert.Equal(t, expected, gjson.GetBytes(w.Body.Bytes(), "methods.0.linked").Bool())
	}
	linked(false)
	flow, cookie := b.accountChallenge(t, token)
	linked(false)
	proof := gin.H{"flow": flow, "password": accessTestPassword}
	b.manage(t, other, "POST", googleMethod+"/confirm", proof, cookie, 409)
	linked(false)
	flow, cookie = b.accountChallenge(t, token)
	proof["flow"] = flow
	b.manage(t, token, "POST", googleMethod+"/confirm", gin.H{"flow": flow, "password": "incorrect"}, cookie, 403)
	b.manage(t, token, "POST", googleMethod+"/confirm", proof, nil, 409)
	linked(false)
	b.manage(t, token, "POST", googleMethod+"/confirm", proof, cookie, 204)
	linked(true)
	b.manage(t, token, "POST", googleMethod+"/confirm", proof, cookie, 409)

	// A separate account cannot see or disconnect this member's identity.
	peer := newAccessTestUser(t, acl.RoleContributor.String())
	peerToken := b.memberSession(t, peer)
	w := b.manage(t, peerToken, "GET", accountMethods, nil, nil, 200)
	require.False(t, gjson.GetBytes(w.Body.Bytes(), "methods.0.linked").Bool())
	b.manage(t, peerToken, "DELETE", googleMethod, gin.H{"password": accessTestPassword}, nil, 404)
	b.manage(t, token, "DELETE", googleMethod, gin.H{"password": "incorrect"}, nil, 403)
	linked(true)
	delete(b.server.clients, "google")
	w = b.manage(t, token, "GET", accountMethods, nil, nil, 200)
	assert.JSONEq(t, `{"methods":[{"id":"google","enabled":false,"linked":true}],"mfa":false}`, w.Body.String())
	b.manage(t, token, "DELETE", googleMethod, gin.H{"password": accessTestPassword}, nil, 204)
	w = b.manage(t, token, "GET", accountMethods, nil, nil, 200)
	assert.JSONEq(t, `{"methods":[],"mfa":false}`, w.Body.String())
	events := b.manage(t, b.token, "GET", adminEvents, nil, nil, 200)
	assert.Contains(t, events.Body.String(), `"action":"linked","account":"`+u.UserName+`","method":"google"`)
	assert.Contains(t, events.Body.String(), `"action":"unlinked","account":"`+u.UserName+`","method":"google"`)
	assert.NotContains(t, events.Body.String(), flow)
}

// TestAdministrationAccountMFA requires the current second factor for either operation, even after the redirect.
func TestAdministrationAccountMFA(t *testing.T) {
	b := administrationBrowser(t)
	u := newAccessTestUser(t, acl.RoleContributor.String())
	t.Cleanup(func() { assert.NoError(t, entity.DeleteSocialLinks(u.UserUID)) })
	token := b.memberSession(t, u)
	flow, cookie := b.accountChallenge(t, token)
	passcode := activateLoginTOTP(t, u)
	w := b.manage(t, token, "GET", accountMethods, nil, nil, 200)
	require.True(t, gjson.GetBytes(w.Body.Bytes(), "mfa").Bool())
	proof := gin.H{"flow": flow, "password": accessTestPassword}
	b.manage(t, token, "POST", googleMethod+"/confirm", proof, cookie, 403)
	code, err := passcode.GenerateCode()
	require.NoError(t, err)
	proof["passcode"] = code
	b.manage(t, token, "POST", googleMethod+"/confirm", proof, cookie, 204)
	b.manage(t, token, "DELETE", googleMethod, gin.H{"password": accessTestPassword, "passcode": "invalid"}, nil, 403)
	w = b.manage(t, token, "GET", accountMethods, nil, nil, 200)
	require.True(t, gjson.GetBytes(w.Body.Bytes(), "methods.0.linked").Bool())
}

// TestAdministrationMemberSettings checks the actual client flags used by the sidebar and account tab.
func TestAdministrationMemberSettings(t *testing.T) {
	b := administrationBrowser(t)
	for _, role := range []acl.Role{acl.RoleContributor, acl.RoleReviewer} {
		t.Run(role.String(), func(t *testing.T) {
			member := newAccessTestUser(t, role.String())
			token := b.memberSession(t, member)
			session, err := entity.FindSession(rnd.SessionID(token))
			require.NoError(t, err)
			client := b.conf.ClientSession(session)
			require.NotNil(t, client.Settings)
			assert.False(t, client.Disable.Settings)
			assert.True(t, client.Settings.Features.Settings)
			assert.True(t, client.Settings.Features.Account)
			b.manage(t, token, "GET", accountMethods, nil, nil, 200)
			b.manage(t, token, "GET", adminEvents, nil, nil, 403)
		})
	}
}

// TestAdministrationEligibility rejects public, delegated, limited and cross-origin access.
func TestAdministrationEligibility(t *testing.T) {
	b := administrationBrowser(t)
	member := newAccessTestUser(t, acl.RoleContributor.String())
	token := b.memberSession(t, member)
	_, client := newOwnedClientSession(t, "config")
	for _, path := range []string{adminMembers, adminEvents} {
		b.manage(t, "", "GET", path, nil, nil, 401)
		b.manage(t, token, "GET", path, nil, nil, 403)
		b.manage(t, client.AuthToken(), "GET", path, nil, nil, 403)
	}
	b.manage(t, "", "GET", accountMethods, nil, nil, 401)
	b.manage(t, token, "POST", accountMethods+"/unknown/start", gin.H{}, nil, 403)
	b.conf.SetAuthMode(config.AuthModePublic)
	b.manage(t, b.token, "GET", adminEvents, nil, nil, 403)
	b.manage(t, token, "GET", accountMethods, nil, nil, 403)
	b.conf.SetAuthMode(config.AuthModePasswd)
	b.conf.Options().DisableSettings = true
	b.manage(t, b.token, "GET", adminEvents, nil, nil, 403)
	b.manage(t, token, "GET", accountMethods, nil, nil, 403)
	b.conf.Options().DisableSettings = false
	b.conf.Options().ReadOnly = true
	b.manage(t, token, "POST", googleMethod+"/start", gin.H{}, nil, 403)
	b.manage(t, b.token, "POST", adminMembers, gin.H{"username": "readonly"}, nil, 403)
	b.conf.Options().ReadOnly = false
	for _, origin := range []string{"", "https://other.example.org"} {
		r := httptest.NewRequest("POST", b.server.origin+"/api/v1"+googleMethod+"/start", strings.NewReader("{}"))
		r.Header.Set(header.ContentType, gin.MIMEJSON)
		r.Header.Set(header.XAuthToken, token)
		if origin != "" {
			r.Header.Set(header.Origin, origin)
		}
		w := httptest.NewRecorder()
		b.app.ServeHTTP(w, r)
		require.Equal(t, http.StatusForbidden, w.Code)
		require.Empty(t, w.Header().Values("Set-Cookie"))
	}
	require.Empty(t, b.server.flows)
}

// TestAdministrationPrivateMembers covers invitation, activation and access revocation without a subscription.
func TestAdministrationPrivateMembers(t *testing.T) {
	b := administrationBrowser(t)
	name := "private-" + rnd.Base36(9)
	b.manage(t, b.token, "POST", adminMembers, gin.H{"username": name, "role": "admin"}, nil, 403)
	invite := b.manage(t, b.token, "POST", adminMembers, gin.H{"username": name, "role": "reviewer"}, nil, 201)
	var first workspaceInvitation
	require.NoError(t, json.Unmarshal(invite.Body.Bytes(), &first))
	require.Equal(t, name, first.Username)
	require.Equal(t, "reviewer", first.Role)
	require.Regexp(t, workspaceCode, first.Code)
	require.WithinDuration(t, time.Now().Add(24*time.Hour), first.ExpiresAt, 5*time.Second)
	u := entity.FindUserByName(name)
	require.NotNil(t, u)
	t.Cleanup(func() {
		entity.UnscopedDb().Unscoped().Delete(&entity.Session{}, "user_uid = ?", u.UserUID)
		entity.UnscopedDb().Unscoped().Delete(&entity.Password{}, "uid = ?", u.UserUID)
		entity.UnscopedDb().Unscoped().Delete(&entity.UserSettings{}, "user_uid = ?", u.UserUID)
		entity.UnscopedDb().Unscoped().Delete(&entity.UserDetails{}, "user_uid = ?", u.UserUID)
		entity.UnscopedDb().Unscoped().Delete(u)
		entity.FlushUserSessionCache(u.UserUID)
	})
	require.False(t, u.SuperAdmin)
	require.False(t, u.VerifyPassword(first.Code))
	pending := b.manage(t, b.token, "GET", adminMembers, nil, nil, 200)
	require.NotContains(t, pending.Body.String(), first.Code)
	path := adminMembers + "/" + u.UserUID
	filter := `#(username=="` + name + `").pending`
	require.True(t, gjson.GetBytes(pending.Body.Bytes(), filter).Bool())
	replacement := b.manage(t, b.token, "POST", path+"/invite", gin.H{}, nil, 201)
	code := gjson.GetBytes(replacement.Body.Bytes(), "activationCode").String()
	require.Regexp(t, workspaceCode, code)
	require.NotEqual(t, first.Code, code)
	activate := gin.H{"username": name, "password": accessTestPassword, "code": first.Code}
	b.manage(t, "", "POST", "/workspace/activate", activate, nil, 400)
	activate["code"] = code
	b.manage(t, "", "POST", "/workspace/activate", activate, nil, 204)
	b.manage(t, "", "POST", "/workspace/activate", activate, nil, 400)
	b.manage(t, b.token, "POST", path+"/invite", gin.H{}, nil, 409)
	active := b.manage(t, b.token, "GET", adminMembers, nil, nil, 200)
	require.False(t, gjson.GetBytes(active.Body.Bytes(), filter).Bool())
	token := b.memberSession(t, u)
	b.manage(t, token, "GET", accountMethods, nil, nil, 200)
	b.manage(t, token, "DELETE", path, nil, nil, 403)
	b.manage(t, b.token, "DELETE", path, nil, nil, 204)
	_, err := entity.FindSession(rnd.SessionID(token))
	require.Error(t, err)
	events := b.manage(t, b.token, "GET", adminEvents, nil, nil, 200)
	assert.Contains(t, events.Body.String(), `"action":"invited","account":"`+name+`"`)
	assert.Contains(t, events.Body.String(), `"action":"revoked","account":"`+name+`"`)
	for _, secret := range []string{first.Code, code, token} {
		assert.NotContains(t, events.Body.String(), secret)
	}
}

// TestAdministrationActivityRedaction exercises the actual event subscription without exposing failed login input.
func TestAdministrationActivityRedaction(t *testing.T) {
	b := administrationBrowser(t)
	badName := "unknown-" + rnd.Base36(9)
	goodName := "known-" + rnd.Base36(9)
	event.LoginError("192.0.2.31", "github", badName, "sample-browser", "private failure detail")
	event.LoginInfo("192.0.2.31", "google", goodName, "sample-browser")
	require.Eventually(t, func() bool {
		for _, item := range adminAccess.list() {
			if item.Account == goodName && item.Action == "signed-in" && item.Method == "google" {
				return true
			}
		}
		return false
	}, 2*time.Second, 10*time.Millisecond)
	w := b.manage(t, b.token, "GET", adminEvents, nil, nil, 200)
	require.NotEmpty(t, gjson.GetBytes(w.Body.Bytes(), `#(action=="denied")`).Raw)
	for _, detail := range []string{badName, "192.0.2.31", "sample-browser", "private failure detail"} {
		assert.NotContains(t, w.Body.String(), detail)
	}
}

// TestAdministrationActivityRetention keeps only the newest hundred events and returns independent snapshots.
func TestAdministrationActivityRetention(t *testing.T) {
	var log recentAccess
	log.add("invited", "first", "")
	for range 99 {
		log.add("signed-in", "user", "local")
	}
	log.add("revoked", "last", "")
	items := log.list()
	require.Len(t, items, 100)
	require.Equal(t, "last", items[0].Account)
	require.Equal(t, "user", items[99].Account)
	items[0].Account = "modified"
	require.Equal(t, "last", log.list()[0].Account)
}
