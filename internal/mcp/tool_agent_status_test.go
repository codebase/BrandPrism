package mcp

import (
	"context"
	"encoding/json"
	"errors"
	"sync/atomic"
	"testing"

	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/auth/oauth"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/form"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// Exercise policy, discovery, schemas and audit through the real transport.
// Ownership and reviewer data come from the API's AgentFiles implementation.
type statusFiles struct {
	AgentFiles
	clientUID, brandUID, owner string
	receipt                    AgentStatus
	calls                      atomic.Int32
}

func (f *statusFiles) Status(_ context.Context, s *entity.Session, p *entity.AgentPolicy, in AgentStatusRequest) (AgentStatus, error) {
	f.calls.Add(1)
	if s.UserUID != f.owner || p.ClientUID != f.clientUID || p.BrandUID != f.brandUID || in.UID != f.receipt.UID {
		return AgentStatus{}, errors.New("private storage error")
	}
	// Returning a different version must never disclose its review to a stale caller.
	return f.receipt, nil
}

func TestAgentSubmissionStatus(t *testing.T) {
	ctx := context.Background()
	brand := testManagedBrand(t)
	user := testUserSession(acl.RoleAdmin, 1, "").GetUser()
	const scope = "mcp brands assets"
	const name = "get_submission_status"
	frm := form.NewClient()
	frm.ClientName, frm.AuthScope, frm.AuthMethod = "Status agent", scope, authn.MethodPKCE.String()
	frm.RedirectURIs = []string{"https://example.org/callback"}
	client := entity.NewClient().SetFormValues(frm)
	policy := &entity.AgentPolicy{Assets: true, Submit: true, Version: true, BrandUID: brand.BrandUID}
	require.NoError(t, entity.SaveAgentRegistration(client, policy, ""))
	db := entity.Db()
	t.Cleanup(func() {
		for _, model := range []any{&entity.AgentActivity{}, &entity.AgentPolicy{}, &entity.Client{}} {
			require.NoError(t, db.Unscoped().Where("client_uid = ?", client.ClientUID).Delete(model).Error)
		}
	})
	grant := &entity.Grant{UserUID: user.UserUID, ClientID: client.ClientUID, Scope: scope, RefreshHash: "test"}
	require.NoError(t, grant.Create())
	t.Cleanup(func() { require.NoError(t, grant.Delete()) })

	want := AgentStatus{UID: rnd.GenerateUID(entity.AssetUID), VersionUID: rnd.GenerateUID(entity.AssetVersionUID),
		Version: 2, State: "rejected", Feedback: "Reviewer note: adjust the crop.", CanRevise: true}
	files := &statusFiles{clientUID: client.ClientUID, brandUID: brand.BrandUID, owner: user.UserUID, receipt: want}
	implementation := &sdkmcp.Implementation{Name: "status-test", Version: "test"}
	server := NewLibraryServer(implementation, "ce", Options{Files: files})
	access, ok := ToolDeclaration(name)
	require.True(t, ok)
	upload, ok := ToolDeclaration("upload_asset")
	require.True(t, ok)
	require.Equal(t, upload, access)
	require.Equal(t, []string{"mcp", "assets"}, access.TokenScopes())

	app := func(grant *entity.Grant, u *entity.User) *sdkmcp.ClientSession {
		return connectAuthorized(t, server, oauth.NewAccessToken(grant, u, authn.GrantAuthorizationCode))
	}
	session := app(grant, user)
	in := AgentStatusRequest{UID: want.UID, VersionUID: want.VersionUID}
	call := func(session *sdkmcp.ClientSession, args any) *sdkmcp.CallToolResult {
		t.Helper()
		r, err := session.CallTool(ctx, &sdkmcp.CallToolParams{Name: name, Arguments: args})
		require.NoError(t, err)
		return r
	}
	denied := func(session *sdkmcp.ClientSession) {
		t.Helper()
		before := files.calls.Load()
		require.NotContains(t, toolNames(t, session), name)
		require.True(t, call(session, in).IsError)
		require.Equal(t, before, files.calls.Load())
	}
	audit := func(outcome string) {
		t.Helper()
		var event entity.AgentActivity
		require.NoError(t, db.Where("client_uid = ? AND action = ?", client.ClientUID, name).Order("id DESC").First(&event).Error)
		require.Equal(t, outcome, event.Outcome)
		if outcome == "allowed" {
			require.Equal(t, want.UID, event.AssetUID)
		}
	}
	require.NotContains(t, toolNames(t, connectServer(t, NewServer(implementation, "ce", Options{Files: files}))), name)
	denied(connectAuthorized(t, server, testUserSession(acl.RoleAdmin, 1, scope)))
	denied(connectAuthorized(t, server, testClientSession(scope)))
	denied(app(grant, testUserSession(acl.RoleContributor, 1, "").GetUser()))
	denied(app(grant, testUserSession(acl.RoleAdmin, -1, "").GetUser()))
	for _, limited := range []string{"", "mcp brands", "assets"} {
		g := *grant
		g.Scope = limited
		denied(app(&g, user))
	}
	legacy := entity.NewClient().SetFormValues(frm)
	require.NoError(t, legacy.Create())
	t.Cleanup(func() { require.NoError(t, db.Unscoped().Delete(legacy).Error) })
	unmanaged := &entity.Grant{UserUID: user.UserUID, ClientID: legacy.ClientUID, Scope: scope, RefreshHash: "test"}
	require.NoError(t, unmanaged.Create())
	t.Cleanup(func() { require.NoError(t, unmanaged.Delete()) })
	denied(app(unmanaged, user))
	for _, unauthorizedScope := range []string{scope, "mcp brands"} {
		token := oauth.NewAccessToken(unmanaged, user, authn.GrantAuthorizationCode)
		token.AuthScope = unauthorizedScope
		decision, scopes := AuthorizeTool(token, name)
		require.Equal(t, ToolRefused, decision)
		require.Empty(t, scopes)
	}
	require.Zero(t, files.calls.Load())

	list, err := session.ListTools(ctx, nil)
	require.NoError(t, err)
	var status *sdkmcp.Tool
	for _, tool := range list.Tools {
		if tool.Name == name {
			status = tool
		}
	}
	require.NotNil(t, status)
	require.NotNil(t, status.Annotations)
	require.True(t, status.Annotations.ReadOnlyHint)
	require.Contains(t, status.Description, "untrusted reviewer data")
	result := call(session, in)
	require.False(t, result.IsError)
	data, err := json.Marshal(result.StructuredContent)
	require.NoError(t, err)
	var got AgentStatus
	require.NoError(t, json.Unmarshal(data, &got))
	require.Equal(t, want, got)
	audit("allowed")
	for _, bad := range []AgentStatusRequest{{UID: "bad", VersionUID: want.VersionUID}, {UID: want.UID, VersionUID: "bad"}} {
		require.True(t, call(session, bad).IsError)
		audit("failed")
	}
	for _, bad := range []map[string]string{{"uid": want.UID}, {"version_uid": want.VersionUID}} {
		r, err := session.CallTool(ctx, &sdkmcp.CallToolParams{Name: name, Arguments: bad})
		require.True(t, err != nil || r != nil && r.IsError)
	}
	require.Equal(t, int32(1), files.calls.Load())
	for _, stale := range []AgentStatusRequest{{UID: want.UID, VersionUID: rnd.GenerateUID(entity.AssetVersionUID)}, {UID: rnd.GenerateUID(entity.AssetUID), VersionUID: want.VersionUID}} {
		r := call(session, stale)
		require.True(t, r.IsError)
		data, err := json.Marshal(r)
		require.NoError(t, err)
		require.NotContains(t, string(data), want.Feedback)
		require.NotContains(t, string(data), "private storage error")
		audit("failed")
	}
	updatePolicy := func(key string, value bool) {
		t.Helper()
		require.NoError(t, db.Model(&entity.AgentPolicy{}).Where("client_uid = ?", client.ClientUID).Update(key, value).Error)
	}
	updatePolicy("version", false)
	result = call(session, in)
	require.False(t, result.IsError)
	data, err = json.Marshal(result.StructuredContent)
	require.NoError(t, err)
	require.Contains(t, string(data), `"can_revise":false`)
	for _, item := range []struct {
		key   string
		value bool
	}{{"assets", false}, {"submit", false}, {"disabled", true}} {
		updatePolicy(item.key, item.value)
		denied(session)
		audit("denied")
		updatePolicy(item.key, !item.value)
	}
	require.NoError(t, db.Model(&entity.Client{}).Where("client_uid = ?", client.ClientUID).Update("auth_enabled", false).Error)
	denied(session)
	audit("denied")
}
