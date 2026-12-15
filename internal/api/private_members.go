package api

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/form"
	"github.com/photoprism/photoprism/internal/photoprism/get"
	"github.com/photoprism/photoprism/internal/server/limiter"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/i18n"
	"gorm.io/gorm"
)

// PrivateMembers registers access management for local library owners.
func PrivateMembers(router *gin.RouterGroup) {
	g := router.Group("/workspace")
	g.GET("/members", listWorkspaceMembers)
	g.POST("/members", addWorkspaceMember)
	g.POST("/members/:uid/invite", renewWorkspaceInvitation)
	g.DELETE("/members/:uid", removeWorkspaceMember)
	g.POST("/activate", activateWorkspaceAccount)
}

type workspaceMember struct {
	UID       string `json:"uid"`
	Username  string `json:"username"`
	Role      string `json:"role"`
	CanRemove bool   `json:"canRemove"`
	Pending   bool   `json:"pending"`
}

var workspaceUsername = regexp.MustCompile("^[a-z][a-z0-9_-]{1,28}[a-z0-9]$")
var workspaceMemberMu sync.Mutex

func workspaceMembers() ([]workspaceMember, error) {
	var users []entity.User
	if err := entity.Db().Where("id > 0 AND (can_login = ? OR super_admin = ? OR webdav = ?) AND user_name <> ''", true, true, true).Order("id ASC").Find(&users).Error; err != nil {
		return nil, err
	}
	result := make([]workspaceMember, 0, len(users))
	uids := make([]string, 0, len(users))
	for i := range users {
		uids = append(uids, users[i].UserUID)
	}
	var credentials []entity.Password
	if err := entity.Db().Select("uid", "hash").Where("uid IN ?", uids).Find(&credentials).Error; err != nil {
		return nil, err
	}
	pending := make(map[string]bool)
	for i := range credentials {
		pending[credentials[i].UID] = credentials[i].InvitationPending()
	}
	for i := range users {
		u := &users[i]
		if !u.IsRegistered() || u.IsDisabled() || u.IsUnknown() {
			continue
		}
		role := u.AclRole()
		result = append(result, workspaceMember{UID: u.UserUID, Username: u.UserName, Role: role.String(), Pending: pending[u.UserUID], CanRemove: !u.SuperAdmin && (role == acl.RoleContributor || role == acl.RoleReviewer)})
	}
	return result, nil
}

func memberAdmin(c *gin.Context) *entity.Session {

	c.Header("Cache-Control", "no-store")
	if get.Config().ReadOnly() && c.Request.Method != http.MethodGet {
		AbortForbidden(c)
		return nil
	}
	return interactiveAccount(c, true)
}

// @Summary List active workspace accounts
// @Tags Workspace
// @Router /api/v1/workspace/members [get]
func listWorkspaceMembers(c *gin.Context) {
	if memberAdmin(c) == nil {
		return
	}
	members, err := workspaceMembers()
	if err != nil {
		AbortUnexpectedError(c)
		return
	}
	c.JSON(http.StatusOK, members)
}

// @Summary Create a contributor or reviewer with a single-use invitation
// @Tags Workspace
// @Router /api/v1/workspace/members [post]
func addWorkspaceMember(c *gin.Context) {
	if memberAdmin(c) == nil {
		return
	}
	var in struct{ Username, Role string }
	if readAssetJSON(c, &in) != nil || !workspaceUsername.MatchString(in.Username) {
		assetError(c, errAssetInput)
		return
	}
	workspaceMemberMu.Lock()
	defer workspaceMemberMu.Unlock()

	if in.Role == "" {
		in.Role = acl.RoleContributor.String()
	}
	if in.Role != acl.RoleContributor.String() && in.Role != acl.RoleReviewer.String() {
		AbortForbidden(c)
		return
	}
	invite := newWorkspaceInvitation(in.Username, in.Role)
	if err := entity.AddInvitedUser(form.User{UserName: in.Username, UserRole: in.Role, CanLogin: true, AuthProvider: authn.ProviderLocal.String(), Password: invite.Code, MCP: -1}, invite.ExpiresAt); err != nil {
		var invalid entity.UserValidationError
		if errors.As(err, &invalid) {
			assetError(c, errAssetInput)
		} else {
			AbortUnexpectedError(c)
		}
		return
	}
	adminAccess.add("invited", invite.Username, "")
	c.JSON(http.StatusCreated, invite)
}

// @Summary Revoke a managed member's account and sessions
// @Tags Workspace
// @Router /api/v1/workspace/members/{uid} [delete]
func removeWorkspaceMember(c *gin.Context) {
	s := memberAdmin(c)
	if s == nil {
		return
	}
	workspaceMemberMu.Lock()
	defer workspaceMemberMu.Unlock()
	uid := c.Param("uid")
	u := entity.FindUserByUID(uid)
	if u == nil || u.UserUID != uid || u.IsDisabled() {
		c.Status(http.StatusNotFound)
		return
	}
	if u.SuperAdmin || u.UserUID == s.UserUID || !u.HasRole(acl.RoleContributor) && !u.HasRole(acl.RoleReviewer) {
		AbortForbidden(c)
		return
	}
	if err := u.Delete(); err != nil {
		AbortUnexpectedError(c)
		return
	}
	adminAccess.add("revoked", u.UserName, "")
	c.Status(http.StatusNoContent)
}

const workspaceInvitationLifetime = 24 * time.Hour

var workspaceCode = regexp.MustCompile("^[0-9a-f]{48}$")

type workspaceInvitation struct {
	Username  string    `json:"username"`
	Role      string    `json:"role"`
	Code      string    `json:"activationCode"`
	ExpiresAt time.Time `json:"expiresAt"`
}

func newWorkspaceInvitation(username, role string) workspaceInvitation {
	var raw [24]byte
	rand.Read(raw[:])
	return workspaceInvitation{Username: username, Role: role, Code: hex.EncodeToString(raw[:]), ExpiresAt: time.Now().UTC().Truncate(time.Second).Add(workspaceInvitationLifetime)}
}

func validWorkspacePassword(p string) bool {
	return len(p) <= 64 && utf8.ValidString(p) && utf8.RuneCountInString(p) >= 14 &&
		p == strings.TrimSpace(p) && !strings.ContainsAny(p, "\x00\n\r") && entity.ValidatePasswordLength(p) == nil
}

func canActivateWorkspaceUser(u *entity.User) bool {
	return u != nil && u.CanLogIn() && u.Provider() == authn.ProviderLocal &&
		(u.IsSuperAdmin() || u.AclRole() == acl.RoleReviewer || u.AclRole() == acl.RoleContributor)
}

// A concurrent renewal, removal or activation must invalidate a stale submission.
func replaceWorkspaceCredential(old *entity.Password, next entity.Password) (bool, error) {
	return replaceWorkspaceCredentialIn(entity.Db(), old, next)
}

func replaceWorkspaceCredentialIn(db *gorm.DB, old *entity.Password, next entity.Password) (bool, error) {
	if old == nil || old.UID == "" || old.UID != next.UID || next.Empty() {
		return false, errors.New("invalid workspace credential")
	}
	result := db.Model(&entity.Password{}).Where("uid = ? AND hash = ?", old.UID, old.Hash).Update("hash", next.Hash)
	return result.RowsAffected == 1, result.Error
}

// @Summary Replace an unused workspace invitation
// @Tags Workspace
// @Router /api/v1/workspace/members/{uid}/invite [post]
func renewWorkspaceInvitation(c *gin.Context) {
	if memberAdmin(c) == nil {
		return
	}
	if readAssetJSON(c, &struct{}{}) != nil {
		assetError(c, errAssetInput)
		return
	}
	workspaceMemberMu.Lock()
	defer workspaceMemberMu.Unlock()
	uid := c.Param("uid")
	u := entity.FindUserByUID(uid)
	if !canActivateWorkspaceUser(u) || u.UserUID != uid || u.SuperAdmin {
		AbortForbidden(c)
		return
	}
	old := entity.FindPassword(uid)
	if !old.InvitationPending() {
		c.Status(http.StatusConflict)
		return
	}
	invite := newWorkspaceInvitation(u.UserName, u.AclRole().String())
	next := entity.NewPassword(uid, invite.Code, false)
	if next.Empty() {
		AbortUnexpectedError(c)
		return
	}
	next.MarkInvitation(invite.ExpiresAt)
	if ok, err := replaceWorkspaceCredential(old, next); err != nil {
		AbortUnexpectedError(c)
	} else if !ok {
		c.Status(http.StatusConflict)
	} else {
		c.JSON(http.StatusCreated, invite)
	}
}

// @Summary Choose a private password using a single-use workspace code
// @Tags Workspace
// @Router /api/v1/workspace/activate [post]
func activateWorkspaceAccount(c *gin.Context) {
	if !privateActivation(c) {
		AbortForbidden(c)
		return
	}
	ip := ClientIP(c)
	r := limiter.Login.Request(ip)
	if r.Reject() || limiter.Auth.Reject(ip) {
		limiter.AbortJSON(c)
		return
	}
	var in struct{ Username, Code, Password string }
	if readAssetJSON(c, &in) != nil || !workspaceUsername.MatchString(in.Username) ||
		!workspaceCode.MatchString(in.Code) || !validWorkspacePassword(in.Password) || in.Password == in.Code {
		assetError(c, errAssetInput)
		return
	}
	invalid := func() { Abort(c, http.StatusBadRequest, i18n.ErrInvalidCredentials) }
	u := entity.FindUserByName(in.Username)
	if !canActivateWorkspaceUser(u) || u.UserName != in.Username || u.SuperAdmin {
		invalid()
		return
	}
	old := entity.FindPassword(u.UserUID)
	if !old.VerifyInvitation(in.Code, time.Now()) {
		invalid()
		return
	}
	next := entity.NewPassword(u.UserUID, in.Password, false)
	workspaceMemberMu.Lock()
	defer workspaceMemberMu.Unlock()
	if !old.InvitationValidAt(time.Now()) || !canActivateWorkspaceUser(entity.FindUserByUID(u.UserUID)) {
		invalid()
		return
	}
	if ok, err := replaceWorkspaceCredential(old, next); err != nil {
		AbortUnexpectedError(c)
	} else if !ok {
		invalid()
	} else {
		r.Success()
		c.Status(http.StatusNoContent)
	}
}
