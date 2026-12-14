package mcp

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"maps"
	"testing"

	"github.com/google/jsonschema-go/jsonschema"
	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/rnd"
)

func TestAgentSubmissionSources(t *testing.T) {
	files := &briefSubmissionFiles{writes: make(chan AgentSubmission, 1)}
	server := NewLibraryServer(&sdkmcp.Implementation{Name: "declared-sources"}, "ce", Options{Files: files})
	p := &entity.AgentPolicy{BrandUID: testManagedBrand(t).BrandUID, Assets: true, Submit: true, Version: true, Download: true}
	client := brandKitSession(t, server, p, "mcp assets")
	setDownload := func(enabled bool) {
		t.Helper()
		require.NoError(t, entity.Db().Model(&entity.AgentPolicy{}).Where("client_uid = ?", p.ClientUID).Update("download", enabled).Error)
	}
	sum := sha256.Sum256([]byte("ab"))
	sources := make([]AgentSource, 9)
	for i := range sources {
		sources[i] = AgentSource{UID: rnd.GenerateUID(entity.AssetUID), VersionUID: rnd.GenerateUID(entity.AssetVersionUID)}
	}
	a, b := sources[0], sources[1]
	require.True(t, (AgentSubmission{}).ValidSources())
	require.True(t, (AgentSubmission{Sources: sources[:8]}).ValidSources())
	require.False(t, (AgentSubmission{Sources: []AgentSource{}}).ValidSources())
	require.False(t, (AgentSubmission{Sources: sources}).ValidSources())

	tools, err := client.ListTools(t.Context(), nil)
	require.NoError(t, err)
	schemas := make(map[string]any)
	for _, tool := range tools.Tools {
		schemas[tool.Name] = tool.InputSchema
	}
	for _, name := range []string{"upload_asset", "create_asset_version"} {
		t.Run(name, func(t *testing.T) {
			raw, err := json.Marshal(schemas[name])
			require.NoError(t, err)
			var schema jsonschema.Schema
			require.NoError(t, json.Unmarshal(raw, &schema))
			require.NotContains(t, schema.Required, "sources")
			field := schema.Properties["sources"]
			require.NotNil(t, field)
			require.Equal(t, "array", field.Type)
			require.Equal(t, jsonschema.Ptr(1), field.MinItems)
			require.Equal(t, jsonschema.Ptr(8), field.MaxItems)
			require.NotNil(t, field.Items)
			require.ElementsMatch(t, []string{"uid", "version_uid"}, field.Items.Required)
			for _, key := range field.Items.Required {
				require.Equal(t, "string", field.Items.Properties[key].Type)
			}

			base := map[string]any{"file_name": "design.png", "sha256": hex.EncodeToString(sum[:]), "data_base64": "YWI="}
			if name == "create_asset_version" {
				base["uid"], base["expected_version_uid"] = rnd.GenerateUID(entity.AssetUID), rnd.GenerateUID(entity.AssetVersionUID)
			}
			call := func(fields map[string]any, denied bool) AgentReceipt {
				t.Helper()
				args := maps.Clone(base)
				maps.Copy(args, fields)
				r, err := client.CallTool(t.Context(), &sdkmcp.CallToolParams{Name: name, Arguments: args})
				if denied {
					require.True(t, err != nil || r != nil && r.IsError, "accepted %#v", fields)
					require.Empty(t, files.writes)
					return AgentReceipt{}
				}
				require.NoError(t, err)
				require.False(t, r.IsError, r.Content)
				var receipt AgentReceipt
				buf, err := json.Marshal(r.StructuredContent)
				require.NoError(t, err)
				require.NoError(t, json.Unmarshal(buf, &receipt))
				if receipt.Transfer != "" {
					require.Empty(t, files.writes)
				} else {
					require.Len(t, files.writes, 1)
					want, _ := fields["sources"].([]AgentSource)
					require.Equal(t, want, (<-files.writes).Sources)
				}
				return receipt
			}
			for _, invalid := range []any{
				nil, "none", []any{}, []any{nil}, sources, a, []any{map[string]any{"uid": a.UID}},
				[]any{map[string]any{"uid": a.UID, "version_uid": a.VersionUID, "title": "untrusted"}},
				[]AgentSource{{UID: a.VersionUID, VersionUID: a.UID}},
				[]AgentSource{a, a}, []AgentSource{a, {UID: a.UID, VersionUID: b.VersionUID}},
				[]AgentSource{a, {UID: b.UID, VersionUID: a.VersionUID}},
			} {
				call(map[string]any{"sources": invalid}, true)
			}
			if name == "create_asset_version" {
				call(map[string]any{"sources": []AgentSource{{UID: base["uid"].(string), VersionUID: a.VersionUID}}}, true)
				call(map[string]any{"sources": []AgentSource{{UID: a.UID, VersionUID: base["expected_version_uid"].(string)}}}, true)
			}
			call(map[string]any{"sources": sources[:8]}, false)
			setDownload(false)
			call(nil, false)
			call(map[string]any{"sources": sources[:1]}, true)
			call(map[string]any{"sources": sources[:1], "more": true, "data_base64": "YQ=="}, true)
			setDownload(true)

			first := call(map[string]any{"sources": sources[:2], "more": true, "data_base64": "YQ=="}, false)
			require.NotEmpty(t, first.Transfer)
			last := map[string]any{"upload_id": first.Transfer, "offset": first.Next, "data_base64": "Yg=="}
			call(last, true)
			last["sources"] = []AgentSource{b, a}
			call(last, true)
			last["sources"] = []AgentSource{a, {UID: b.UID, VersionUID: sources[2].VersionUID}}
			call(last, true)
			last["sources"] = sources[:2]
			setDownload(false)
			call(last, true)
			setDownload(true)
			call(last, false)

			// A declaration cannot be retrofitted partway through a plain upload.
			first = call(map[string]any{"more": true, "data_base64": "YQ=="}, false)
			last["upload_id"] = first.Transfer
			call(last, true)
			delete(last, "sources")
			call(last, false)
		})
	}
}
