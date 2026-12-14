package mcp

import (
	"context"
	"encoding/json"
	"errors"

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
	return entity.FindAgentPolicy(grant.ClientID)
}

var errAgentAccess = errors.New("agent access unavailable")

const submissionStatusTool = "get_submission_status"

func agentPermits(p *entity.AgentPolicy, name string) bool {
	if p != nil && p.Disabled {
		return false
	}
	switch name {
	case submissionStatusTool:
		if p == nil || !p.Assets || !p.Submit {
			return false
		}
		// Resolve the live registration for discovery and calls. A leftover
		// policy alone must never expose unpublished review data.
		client := entity.FindClientByUID(p.ClientUID)
		return client != nil && client.ManagedAgent && client.IsApp() && !client.Disabled()
	case "download_asset":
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
	if call, ok := req.(*sdkmcp.CallToolRequest); ok && call.Params != nil {
		_ = json.Unmarshal(call.Params.Arguments, &args)
	}
	if e := entity.RecordAgentActivity(policy.ClientUID, name, args.UID, outcome); e != nil {
		return toolNotAvailable(name), nil
	}
	return result, err
}
