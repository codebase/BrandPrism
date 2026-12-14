package mcp

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"testing"

	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// The API checks the actual campaign and revision in its write transaction.
// Capture exactly what reaches that boundary after MCP authorization and assembly.
type briefSubmissionFiles struct {
	AgentFiles
	writes chan AgentSubmission
}

func (f *briefSubmissionFiles) Submit(_ context.Context, _ *entity.Session, _ *entity.AgentPolicy, in AgentSubmission, _ io.Reader) (AgentReceipt, error) {
	f.writes <- in
	return AgentReceipt{UID: rnd.GenerateUID(entity.AssetUID), VersionUID: rnd.GenerateUID(entity.AssetVersionUID), Version: 1, State: "in_review"}, nil
}

func TestAgentSubmissionBriefRevision(t *testing.T) {
	const scope = "mcp brands assets"
	brand := testManagedBrand(t)
	files := &briefSubmissionFiles{writes: make(chan AgentSubmission, 1)}
	server := NewLibraryServer(&sdkmcp.Implementation{Name: "brief-submission"}, "ce", Options{Files: files})
	policy := func(briefs bool) *entity.AgentPolicy {
		return &entity.AgentPolicy{BrandUID: brand.BrandUID, Assets: true, Briefs: briefs, Submit: true, Version: true}
	}
	p := policy(true)
	client := brandKitSession(t, server, p, scope)
	noBriefs := brandKitSession(t, server, policy(false), scope)
	noBrands := brandKitSession(t, server, policy(true), "mcp assets")
	noAssets := brandKitSession(t, server, policy(true), "mcp brands")
	sum := sha256.Sum256([]byte("ab"))
	encode := func(s string) string { return base64.StdEncoding.EncodeToString([]byte(s)) }
	input := agentUpload{
		AgentSubmission: AgentSubmission{FileName: "design.svg", SHA256: hex.EncodeToString(sum[:]), CampaignUID: rnd.GenerateUID(entity.CampaignUID), ExpectedBriefRevision: 7},
		Data:            encode("ab"),
	}
	call := func(session *sdkmcp.ClientSession, name string, in agentUpload, denied bool) AgentReceipt {
		t.Helper()
		result, err := session.CallTool(t.Context(), &sdkmcp.CallToolParams{Name: name, Arguments: in})
		require.NoError(t, err)
		require.Equal(t, denied, result.IsError, result.Content)
		if denied || in.More {
			require.Empty(t, files.writes)
		} else {
			require.Len(t, files.writes, 1)
			require.Equal(t, in.AgentSubmission, <-files.writes)
		}
		if denied {
			return AgentReceipt{}
		}
		var receipt AgentReceipt
		data, err := json.Marshal(result.StructuredContent)
		require.NoError(t, err)
		require.NoError(t, json.Unmarshal(data, &receipt))
		return receipt
	}
	for _, name := range []string{"upload_asset", "create_asset_version"} {
		in := input
		if name == "create_asset_version" {
			in.UID, in.ExpectedVersionUID = rnd.GenerateUID(entity.AssetUID), rnd.GenerateUID(entity.AssetVersionUID)
		}
		call(client, name, in, false)
		for _, limited := range []*sdkmcp.ClientSession{noBriefs, noBrands, noAssets} {
			call(limited, name, in, true)
		}
		for _, id := range []string{"", "invalid"} {
			missing := in
			missing.CampaignUID = id
			call(client, name, missing, true)
		}
		plain := in
		plain.ExpectedBriefRevision = 0
		if name == "create_asset_version" {
			call(client, name, plain, true)
			plain.CampaignUID = ""
		}
		// Regular submissions need no additional brief permission or brand scope.
		call(noBriefs, name, plain, false)
		call(noBrands, name, plain, false)

		first := in
		first.Data, first.More = encode("a"), true
		next := call(client, name, first, false)
		require.NotEmpty(t, next.Transfer)
		require.Equal(t, 1, next.Next)
		in.Data, in.Transfer, in.Offset = encode("b"), next.Transfer, next.Next
		for _, revision := range []uint{0, 8} {
			changed := in
			changed.ExpectedBriefRevision = revision
			call(client, name, changed, true)
		}
		changed := in
		changed.CampaignUID = rnd.GenerateUID(entity.CampaignUID)
		call(client, name, changed, true)
		setBriefs := func(enabled bool) {
			t.Helper()
			require.NoError(t, entity.Db().Model(&entity.AgentPolicy{}).Where("client_uid = ?", p.ClientUID).Update("briefs", enabled).Error)
		}
		setBriefs(false)
		call(client, name, in, true)
		setBriefs(true)
		call(client, name, in, false)
	}
	// Exercise explicit zero separately from omission. Invalid numbers must
	// never silently become an unguarded submission.
	for _, revision := range []any{0, -1, 1.5, "7"} {
		result, err := noBriefs.CallTool(t.Context(), &sdkmcp.CallToolParams{Name: "upload_asset", Arguments: map[string]any{
			"file_name": input.FileName, "sha256": input.SHA256, "data_base64": input.Data,
			"campaign_uid": input.CampaignUID, "expected_brief_revision": revision,
		}})
		if revision == 0 {
			require.NoError(t, err)
			require.False(t, result.IsError)
			require.Len(t, files.writes, 1)
			require.Zero(t, (<-files.writes).ExpectedBriefRevision)
			continue
		}
		require.True(t, err != nil || result != nil && result.IsError)
		require.Empty(t, files.writes)
	}
	require.NoError(t, entity.Db().Model(&entity.Client{}).Where("client_uid = ?", p.ClientUID).Update("auth_enabled", false).Error)
	call(client, "upload_asset", input, true)
}
