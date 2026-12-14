package mcp

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"

	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
)

// A client policy is looked up from the server-side grant on every call.
// Clients cannot select a workspace or pass an identity in tool arguments.
type agentKey struct{}

func agentPolicy(ctx context.Context) *entity.AgentPolicy {
	p, _ := ctx.Value(agentKey{}).(*entity.AgentPolicy)
	return p
}

func resolveAgent(s *entity.Session) (*entity.AgentPolicy, error) {
	if s == nil || !s.IsOAuthApp() {
		return nil, nil
	}
	grant, err := entity.LookupGrant(s.AuthID)
	if err != nil || grant == nil || grant.UserUID == "" || grant.UserUID != s.UserUID || grant.ClientID == "" {
		return nil, errAgentAccess
	}
	p, err := entity.FindAgentPolicy(grant.ClientID)
	if err != nil || p == nil || p.Disabled {
		// Legacy registrations have no managed policy. Keep their existing
		// catalog scopes and authorization path unchanged.
		return p, err
	}
	if !ValidManagedGrant(entity.FindClientByUID(p.ClientUID), grant, s) {
		// Keep the policy for denial auditing. Never turn a stale managed
		// token into a legacy token by dropping its brand restriction.
		return p, errAgentAccess
	}
	return p, nil
}

// ValidManagedGrant checks the current client and grant against an issued
// access token. An app's registered scopes can change before token expiry.
// Callers must separately enforce the policy, account and requested action.
func ValidManagedGrant(client *entity.Client, grant *entity.Grant, s *entity.Session) bool {
	if client == nil || grant == nil || s == nil || !s.IsOAuthApp() ||
		!client.ManagedAgent || !client.IsApp() || client.Disabled() ||
		grant.ClientID == "" || grant.ClientID != client.ClientUID ||
		grant.GrantUID == "" || grant.GrantUID != s.AuthID ||
		grant.UserUID == "" || grant.UserUID != s.UserUID {
		return false
	}
	// Settings issues only explicit resource names. A wildcard or a
	// read/write modifier cannot be represented by a managed OAuth token.
	registered, granted, token := strings.Fields(client.Scope()), strings.Fields(grant.Scope), strings.Fields(s.AuthScope)
	for _, scopes := range [][]string{registered, granted, token} {
		if !slices.Contains(scopes, acl.ResourceMCP.String()) {
			return false
		}
		for _, name := range scopes {
			switch acl.Resource(name) {
			case acl.ResourceMCP, acl.ResourceBrands, acl.ResourceAssets:
			default:
				return false
			}
		}
	}
	for _, name := range token {
		if !slices.Contains(registered, name) || !slices.Contains(granted, name) {
			return false
		}
	}
	return true
}

var errAgentAccess = errors.New("agent access unavailable")

const submissionStatusTool = "get_submission_status"

// A leftover policy alone cannot authorize access to private campaign or review data.
func activeAgentClient(p *entity.AgentPolicy) bool {
	if p == nil || p.Disabled {
		return false
	}
	client := entity.FindClientByUID(p.ClientUID)
	return client != nil && client.ManagedAgent && client.IsApp() && !client.Disabled()
}

func agentPermits(p *entity.AgentPolicy, name string) bool {
	if p != nil && p.Disabled {
		return false
	}
	switch name {
	case listCampaignsTool, campaignBriefTool:
		return p != nil && p.Assets && (name != campaignBriefTool || p.Briefs) && activeAgentClient(p)
	case watchEventsTool:
		return p != nil && p.Assets && activeAgentClient(p)
	case submissionStatusTool:
		return p != nil && p.Assets && p.Submit && activeAgentClient(p)
	case "download_asset", previewAssetTool:
		return p != nil && p.Assets && p.Download
	case "upload_asset":
		return p != nil && p.Assets && p.Submit
	case "create_asset_version":
		return p != nil && p.Assets && p.Submit && p.Version
	}
	if p == nil {
		return true
	}
	access, ok := ToolDeclaration(name)
	return ok && (access.Static || access.Resource == acl.ResourceBrands || p.Assets && access.Resource == acl.ResourceAssets)
}

func agentCall(ctx context.Context, next sdkmcp.MethodHandler, req sdkmcp.Request, policy *entity.AgentPolicy, name string) (sdkmcp.Result, error) {
	result, err := next(context.WithValue(ctx, agentKey{}, policy), "tools/call", req)
	outcome := "allowed"
	if r, ok := result.(*sdkmcp.CallToolResult); err != nil || !ok || r.IsError {
		outcome = "failed"
	}
	// Successful mutations commit their event with the version. Incomplete
	// transfers never create a library record.
	if outcome == "allowed" && (name == "upload_asset" || name == "create_asset_version") {
		return result, err
	}
	var args struct {
		UID string `json:"uid"`
	}
	// Watch and campaign activity records the tool and outcome only, never query text,
	// campaign identifiers or an unexpected uid supplied by the caller.
	if call, ok := req.(*sdkmcp.CallToolRequest); ok && call.Params != nil && !isCampaignTool(name) && name != watchEventsTool {
		_ = json.Unmarshal(call.Params.Arguments, &args)
	}
	if e := entity.RecordAgentActivity(policy.ClientUID, name, args.UID, outcome); e != nil {
		return toolNotAvailable(name), nil
	}
	return result, err
}
