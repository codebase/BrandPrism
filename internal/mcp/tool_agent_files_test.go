package mcp

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"maps"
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

func TestAgentSubmissionReviewBatch(t *testing.T) {
	const batch = "0123456789abcdef0123456789abcdef"
	files := &briefSubmissionFiles{writes: make(chan AgentSubmission, 1)}
	server := NewLibraryServer(&sdkmcp.Implementation{Name: "review-options"}, "ce", Options{Files: files})
	p := &entity.AgentPolicy{BrandUID: testManagedBrand(t).BrandUID, Assets: true, Submit: true, Version: true}
	client := brandKitSession(t, server, p, "mcp assets")
	sum := sha256.Sum256([]byte("ab"))
	base := map[string]any{"file_name": "option.webp", "sha256": hex.EncodeToString(sum[:]), "ai_model": "Studio", "data_base64": "YWI="}
	call := func(tool string, extra map[string]any, denied bool) AgentReceipt {
		t.Helper()
		args := maps.Clone(base)
		maps.Copy(args, extra)
		r, err := client.CallTool(t.Context(), &sdkmcp.CallToolParams{Name: tool, Arguments: args})
		if denied {
			require.True(t, err != nil || r != nil && r.IsError)
			require.Empty(t, files.writes)
			return AgentReceipt{}
		}
		require.NoError(t, err)
		require.False(t, r.IsError, r.Content)
		var receipt AgentReceipt
		b, err := json.Marshal(r.StructuredContent)
		require.NoError(t, err)
		require.NoError(t, json.Unmarshal(b, &receipt))
		return receipt
	}
	const upload = "upload_asset"
	for _, invalid := range []map[string]any{
		{"review_batch": batch}, {"review_option": 1}, {"review_batch": ""}, {"review_option": 0},
		{"review_anchor": ""}, {"review_anchor": rnd.GenerateUID(entity.AssetVersionUID)},
		{"review_batch": batch, "review_option": 2, "review_anchor": "unknown"},
		{"review_batch": "", "review_option": 0}, {"review_batch": batch, "review_option": 0},
		{"review_batch": batch, "review_option": -1}, {"review_batch": batch, "review_option": 5},
		{"review_batch": batch, "review_option": 1.5}, {"review_batch": batch, "review_option": "1"},
		{"review_batch": batch[:31], "review_option": 1}, {"review_batch": batch + "a", "review_option": 1},
		{"review_batch": "A" + batch[1:], "review_option": 1}, {"review_batch": "z" + batch[1:], "review_option": 1},
		{"review_batch": batch, "review_option": 1, "ai_model": "   "},
		{"review_batch": batch, "review_option": 1, "file_name": "active.svg"},
		{"review_batch": batch, "review_option": 1, "file_name": "animation.gif"},
	} {
		call(upload, invalid, true)
	}
	call("create_asset_version", map[string]any{"review_batch": batch, "review_option": 1,
		"uid": rnd.GenerateUID(entity.AssetUID), "expected_version_uid": rnd.GenerateUID(entity.AssetVersionUID)}, true)
	call(upload, nil, false)
	require.Len(t, files.writes, 1)
	require.Empty(t, (<-files.writes).ReviewBatch)
	for index, name := range []string{"one.webp", "two.PNG", "three.jpg", "four.jpeg"} {
		call(upload, map[string]any{"file_name": name, "review_batch": batch, "review_option": index + 1}, false)
		require.Len(t, files.writes, 1)
		saved := <-files.writes
		require.Equal(t, batch, saved.ReviewBatch)
		require.Equal(t, uint(index+1), saved.ReviewOption)
	}

	// The token and option are immutable across all chunks, including the last.
	first := call(upload, map[string]any{"review_batch": batch, "review_option": 3, "more": true, "data_base64": "YQ=="}, false)
	require.NotEmpty(t, first.Transfer)
	next := map[string]any{"upload_id": first.Transfer, "offset": first.Next, "data_base64": "Yg=="}
	call(upload, next, true)
	next["review_batch"], next["review_option"] = batch, 2
	call(upload, next, true)
	next["review_batch"], next["review_option"] = "a"+batch[1:], 3
	call(upload, next, true)
	next["review_batch"] = batch
	call(upload, next, false)
	require.Len(t, files.writes, 1)
	require.EqualValues(t, 3, (<-files.writes).ReviewOption)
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
		AgentSubmission: AgentSubmission{FileName: "design.svg", SHA256: hex.EncodeToString(sum[:]), CampaignUID: rnd.GenerateUID(entity.CampaignUID), ExpectedBriefRevision: 7, ExpectedKitRevision: 5},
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
		call(noBriefs, name, plain, false)
		call(noBrands, name, plain, true)
		plain.ExpectedKitRevision = 0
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
			changed.ExpectedKitRevision = revision
			call(client, name, changed, true)
			changed = in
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
		invalid, err := client.CallTool(t.Context(), &sdkmcp.CallToolParams{Name: "upload_asset", Arguments: map[string]any{
			"file_name": input.FileName, "sha256": input.SHA256, "data_base64": input.Data, "expected_kit_revision": revision,
		}})
		require.True(t, err != nil || invalid != nil && invalid.IsError)
		require.Empty(t, files.writes)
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
