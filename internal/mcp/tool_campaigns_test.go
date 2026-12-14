package mcp

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/rnd"
)

func campaignCall(t *testing.T, session *sdkmcp.ClientSession, name string, args any, denied bool) gjson.Result {
	t.Helper()
	result, err := session.CallTool(t.Context(), &sdkmcp.CallToolParams{Name: name, Arguments: args})
	require.NoError(t, err)
	require.Equal(t, denied, result.IsError, result.Content)
	data, err := json.Marshal(result)
	require.NoError(t, err)
	require.NotContains(t, string(data), "private-")
	if denied {
		require.Nil(t, result.StructuredContent)
	}
	data, err = json.Marshal(result.StructuredContent)
	require.NoError(t, err)
	return gjson.ParseBytes(data)
}

func TestDAMCampaignPages(t *testing.T) {
	b, other := testManagedBrand(t), testManagedBrand(t)
	db := entity.Db()
	t.Cleanup(func() {
		require.NoError(t, entity.UnscopedDb().Where("brand_id IN ?", []string{b.BrandUID, other.BrandUID}).Delete(&entity.Campaign{}).Error)
	})
	var rows []entity.Campaign
	for i := 0; i < 101; i++ {
		rows = append(rows, entity.Campaign{BrandID: b.BrandUID, CampaignName: fmt.Sprintf("Launch %03d", i), Slug: fmt.Sprintf("private-slug-%d", i),
			Brief: "private-text", DueDate: "2040-02-01", Revision: 4})
	}
	rows[100].CampaignName += " %_!"
	rows[100].Brief, rows[100].ShareBrief = "Shared reference only", true
	rows[1].Brief, rows[1].ShareBrief = " \t\n ", true
	rows[2].Brief, rows[2].ShareBrief, rows[2].DueDate = "No date", true, ""
	rows = append(rows,
		entity.Campaign{BrandID: other.BrandUID, CampaignName: "private-other %_!", Slug: "other", Brief: "private-cross-brand", ShareBrief: true},
		entity.Campaign{BrandID: b.BrandUID, CampaignName: "private-deleted %_!", Slug: "retired", Brief: "private-removed", ShareBrief: true})
	require.NoError(t, db.CreateInBatches(&rows, 20).Error)
	require.NoError(t, db.Delete(&rows[102]).Error)
	server := NewLibraryServer(&sdkmcp.Implementation{Name: "campaign-test"}, "ce", Options{})
	p := &entity.AgentPolicy{BrandUID: b.BrandUID, Assets: true, Briefs: true}
	session := brandKitSession(t, server, p, "mcp brands assets")
	list := func(in campaignFilter) gjson.Result {
		t.Helper()
		return campaignCall(t, session, listCampaignsTool, in, false)
	}
	kit := campaignCall(t, session, "get_brand_kit", brandKitInput{BrandUID: b.BrandUID}, false)
	require.True(t, kit.Get("campaigns_truncated").Bool())
	require.EqualValues(t, 100, kit.Get("campaigns.#").Int())
	require.Equal(t, rows[99].CampaignUID, kit.Get("campaigns.99.uid").String())
	require.Len(t, kit.Get("campaigns.0").Map(), 2)
	first := list(campaignFilter{Limit: 100})
	require.EqualValues(t, 50, first.Get("items.#").Int())
	require.True(t, first.Get("truncated").Bool())
	second := list(campaignFilter{Limit: 50, Offset: int(first.Get("next_offset").Int())})
	require.Equal(t, rows[50].CampaignUID, second.Get("items.0.uid").String())
	require.EqualValues(t, 100, second.Get("next_offset").Int())
	tail := list(campaignFilter{Offset: 100})
	require.EqualValues(t, 1, tail.Get("items.#").Int())
	require.False(t, tail.Get("truncated").Bool())
	require.False(t, tail.Get("next_offset").Exists())
	last := rows[100]
	require.Len(t, tail.Get("items.0").Map(), 2)
	require.Equal(t, last.CampaignUID, tail.Get("items.0.uid").String())
	require.Equal(t, last.CampaignName, tail.Get("items.0.name").String())
	require.JSONEq(t, tail.Raw, list(campaignFilter{Query: "LAUNCH 100 %_!"}).Raw)
	require.EqualValues(t, 0, list(campaignFilter{Query: "Launch %"}).Get("items.#").Int())
	require.EqualValues(t, 0, list(campaignFilter{Query: last.Brief}).Get("items.#").Int())
	for _, bad := range []campaignFilter{{Limit: -1}, {Offset: -1}, {Query: strings.Repeat("a", maxQueryLength+1)}} {
		campaignCall(t, session, listCampaignsTool, bad, true)
	}
	brief := func(uid string, denied bool) gjson.Result {
		t.Helper()
		return campaignCall(t, session, campaignBriefTool, campaignBriefInput{CampaignUID: uid}, denied)
	}
	detail := brief(last.CampaignUID, false)
	require.Len(t, detail.Map(), 5)
	require.Equal(t, last.CampaignName, detail.Get("name").String())
	require.Equal(t, last.CampaignUID, detail.Get("uid").String())
	require.Equal(t, last.Brief, detail.Get("brief").String())
	require.Equal(t, last.DueDate, detail.Get("due_date").String())
	require.EqualValues(t, last.Revision, detail.Get("revision").Uint())
	require.False(t, brief(rows[2].CampaignUID, false).Get("due_date").Exists())
	for _, uid := range []string{"bad", rnd.GenerateUID(entity.CampaignUID), rows[0].CampaignUID, rows[1].CampaignUID, rows[101].CampaignUID, rows[102].CampaignUID} {
		brief(uid, true)
	}
	require.NoError(t, db.Model(&last).Update("share_brief", false).Error)
	brief(last.CampaignUID, true)
	var events []entity.AgentActivity
	require.NoError(t, db.Where("client_uid = ? AND action IN ?", p.ClientUID, []string{listCampaignsTool, campaignBriefTool}).Find(&events).Error)
	outcomes := map[string]bool{}
	for _, event := range events {
		require.Empty(t, event.AssetUID)
		require.Empty(t, event.VersionUID)
		outcomes[event.Action+" "+event.Outcome] = true
	}
	for _, action := range []string{listCampaignsTool, campaignBriefTool} {
		require.True(t, outcomes[action+" allowed"])
		require.True(t, outcomes[action+" failed"])
	}
}

func TestDAMCampaignAccess(t *testing.T) {
	const both = "mcp brands assets"
	b := testManagedBrand(t)
	shared := &entity.Campaign{BrandID: b.BrandUID, CampaignName: "Design", Slug: "design", ShareBrief: true, Brief: "Shared for review"}
	require.NoError(t, entity.Db().Create(shared).Error)
	t.Cleanup(func() { require.NoError(t, entity.UnscopedDb().Delete(shared).Error) })
	implementation := &sdkmcp.Implementation{Name: "campaign-access"}
	server := NewLibraryServer(implementation, "ce", Options{})
	reference := connectServer(t, NewServer(implementation, "ce", Options{}))
	tools := []string{listCampaignsTool, campaignBriefTool}
	args := map[string]any{listCampaignsTool: campaignFilter{}, campaignBriefTool: campaignBriefInput{CampaignUID: shared.CampaignUID}}
	for _, name := range tools {
		require.NotContains(t, toolNames(t, reference), name)
		access, ok := ToolDeclaration(name)
		require.True(t, ok)
		require.Equal(t, []string{"mcp", "brands", "assets"}, access.TokenScopes())
	}
	deny := func(token *entity.Session, names ...string) {
		t.Helper()
		session := connectAuthorized(t, server, token)
		listed := toolNames(t, session)
		for _, name := range names {
			require.NotContains(t, listed, name)
			campaignCall(t, session, name, args[name], true)
		}
	}
	for _, token := range []*entity.Session{
		testUserSession(acl.RoleAdmin, 1, both), testClientSession("*"),
		brandKitToken(t, nil, both), brandKitToken(t, nil, "mcp brands"),
		brandKitToken(t, &entity.AgentPolicy{BrandUID: b.BrandUID}, both),
	} {
		deny(token, tools...)
		for _, name := range tools {
			decision, scopes := AuthorizeTool(token, name)
			require.Equal(t, ToolRefused, decision)
			require.Empty(t, scopes)
		}
	}
	reader := brandKitToken(t, &entity.AgentPolicy{BrandUID: b.BrandUID, Assets: true}, both)
	deny(reader, campaignBriefTool)
	decision, scopes := AuthorizeTool(reader, campaignBriefTool)
	require.Equal(t, ToolRefused, decision)
	require.Empty(t, scopes)
	session := connectAuthorized(t, server, reader)
	require.Contains(t, toolNames(t, session), listCampaignsTool)
	campaignCall(t, session, listCampaignsTool, campaignFilter{}, false)
	p := &entity.AgentPolicy{BrandUID: b.BrandUID, Assets: true, Briefs: true}
	token := brandKitToken(t, p, both)
	active := connectAuthorized(t, server, token)
	list, err := active.ListTools(t.Context(), nil)
	require.NoError(t, err)
	for _, name := range tools {
		require.Contains(t, toolNames(t, active), name)
		for _, tool := range list.Tools {
			if tool.Name == name {
				require.Contains(t, tool.Description, "untrusted campaign reference")
				require.True(t, tool.Annotations.ReadOnlyHint)
			}
		}
	}
	for _, scope := range []string{"", "mcp brands", "mcp assets", "brands assets"} {
		limited := brandKitToken(t, &entity.AgentPolicy{BrandUID: b.BrandUID, Assets: true, Briefs: true}, scope)
		deny(limited, tools...)
	}
	// Re-check live policy and client state even on an already open session.
	stale := func() {
		t.Helper()
		listed := toolNames(t, active)
		for _, name := range tools {
			require.NotContains(t, listed, name)
			campaignCall(t, active, name, args[name], true)
		}
	}
	require.NoError(t, entity.Db().Model(&entity.AgentPolicy{}).Where("client_uid = ?", p.ClientUID).Update("briefs", false).Error)
	require.NotContains(t, toolNames(t, active), campaignBriefTool)
	campaignCall(t, active, campaignBriefTool, args[campaignBriefTool], true)
	require.NoError(t, entity.Db().Model(&entity.Client{}).Where("client_uid = ?", p.ClientUID).Update("auth_enabled", false).Error)
	stale()
	retired := &entity.AgentPolicy{BrandUID: b.BrandUID, Assets: true, Briefs: true}
	withoutPolicy := brandKitToken(t, retired, both)
	require.NoError(t, entity.Db().Delete(retired).Error)
	deny(withoutPolicy, tools...)
	require.NoError(t, b.Delete())
	deny(reader, tools...)
}
