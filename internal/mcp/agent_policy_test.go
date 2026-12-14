package mcp

import (
	"testing"

	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/auth/oauth"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/rnd"
)

func TestValidManagedGrant(t *testing.T) {
	const all = "mcp brands assets"
	user := testUserSession(acl.RoleAdmin, 1, "").GetUser()
	client := entity.NewClient()
	client.ClientUID = rnd.GenerateUID(entity.ClientUID)
	client.ManagedAgent, client.AuthMethod, client.AuthScope = true, authn.MethodPKCE.String(), all
	grant := &entity.Grant{GrantUID: rnd.GenerateUID(entity.GrantUID), ClientID: client.ClientUID, UserUID: user.UserUID, Scope: all}
	token := oauth.NewAccessToken(grant, user, authn.GrantAuthorizationCode)
	require.True(t, ValidManagedGrant(client, grant, token))
	require.False(t, ValidManagedGrant(nil, grant, token))
	require.False(t, ValidManagedGrant(client, nil, token))
	require.False(t, ValidManagedGrant(client, grant, nil))
	for _, scope := range []string{"mcp", "brands mcp", "mcp assets", "assets mcp brands"} {
		token.AuthScope = scope
		require.True(t, ValidManagedGrant(client, grant, token), scope)
	}
	for _, scope := range []string{"", "*", "brands assets", "mcp brands assets read", "mcp brands assets photos"} {
		token.AuthScope = scope
		require.False(t, ValidManagedGrant(client, grant, token), scope)
	}
	token.AuthScope = all
	for _, scope := range []string{"mcp", "mcp assets", "mcp brands", "read", "*", "read mcp brands assets"} {
		client.AuthScope = scope
		require.False(t, ValidManagedGrant(client, grant, token), scope)
		client.AuthScope = all
		grant.Scope = scope
		require.False(t, ValidManagedGrant(client, grant, token), scope)
		grant.Scope = all
	}
	for _, field := range []*string{&grant.ClientID, &grant.GrantUID, &grant.UserUID, &client.AuthMethod, &token.AuthProvider} {
		old := *field
		*field = "different"
		require.False(t, ValidManagedGrant(client, grant, token))
		*field = old
	}
	client.AuthEnabled = false
	require.False(t, ValidManagedGrant(client, grant, token))
	client.AuthEnabled, client.ManagedAgent = true, false
	require.False(t, ValidManagedGrant(client, grant, token))
}

func TestAgentTokenScopeChange(t *testing.T) {
	const all, limited = "mcp brands assets", "mcp brands"
	brand := testManagedBrand(t)
	p := &entity.AgentPolicy{BrandUID: brand.BrandUID, Assets: true, Briefs: true, Submit: true}
	token := brandKitToken(t, p, all)
	server := NewLibraryServer(&sdkmcp.Implementation{Name: "managed-scope-test"}, "ce", Options{Files: &briefSubmissionFiles{}})
	session := connectAuthorized(t, server, token)
	kit := brandKitInput{BrandUID: brand.BrandUID}
	active := func() {
		t.Helper()
		names := toolNames(t, session)
		for _, name := range []string{"get_brand_kit", campaignBriefTool, "search_assets", "upload_asset"} {
			require.Contains(t, names, name)
		}
		campaignCall(t, session, "get_brand_kit", kit, false)
	}
	stale := func() {
		t.Helper()
		policy, err := resolveAgent(token)
		require.ErrorIs(t, err, errAgentAccess)
		require.NotNil(t, policy)
		require.Equal(t, p.ClientUID, policy.ClientUID)
		require.Empty(t, toolNames(t, session))
		campaignCall(t, session, "get_brand_kit", kit, true)
		campaignCall(t, session, "search_assets", SearchAssetsInput{}, true)
		decision, scopes := AuthorizeTool(token, campaignBriefTool)
		require.Equal(t, ToolRefused, decision)
		require.Empty(t, scopes)
	}
	active()
	db := entity.Db()
	require.NoError(t, db.Model(&entity.Client{}).Where("client_uid = ?", p.ClientUID).Update("auth_scope", limited).Error)
	stale()

	// A newly narrowed token on the same grant may still read its assigned kit.
	grant := entity.FindGrant(token.AuthID)
	require.NotNil(t, grant)
	fresh := oauth.NewAccessToken(grant, token.GetUser(), authn.GrantRefreshToken)
	fresh.AuthScope = limited
	reduced := connectAuthorized(t, server, fresh)
	campaignCall(t, reduced, "get_brand_kit", kit, false)
	require.NotContains(t, toolNames(t, reduced), campaignBriefTool)
	require.NoError(t, db.Model(&entity.Client{}).Where("client_uid = ?", p.ClientUID).Update("auth_scope", all).Error)
	active()
	require.NoError(t, db.Model(&entity.Grant{}).Where("grant_uid = ?", token.AuthID).Update("scope", limited).Error)
	stale()

	// Legacy registered and metadata-URL apps keep their independent scope rules.
	legacy := brandKitToken(t, nil, "mcp brands")
	policy, err := resolveAgent(legacy)
	require.NoError(t, err)
	require.Nil(t, policy)
	campaignCall(t, connectAuthorized(t, server, legacy), "get_brand_kit", kit, false)
	external := &entity.Grant{ClientID: "https://example.org/" + p.ClientUID + ".json", UserUID: token.UserUID, Scope: "mcp photos", RefreshHash: "test"}
	require.NoError(t, external.Create())
	t.Cleanup(func() { require.NoError(t, external.Delete()) })
	policy, err = resolveAgent(oauth.NewAccessToken(external, token.GetUser(), authn.GrantAuthorizationCode))
	require.NoError(t, err)
	require.Nil(t, policy)
}
