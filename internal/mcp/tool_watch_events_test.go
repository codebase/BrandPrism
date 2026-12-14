package mcp

import (
	"context"
	"crypto/rand"
	"strings"
	"testing"
	"time"

	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/auth/tokens"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// TestWatchEvents checks incremental polling and isolation through the authenticated MCP transport.
func TestWatchEvents(t *testing.T) {
	signer := tokens.OAuth
	t.Cleanup(func() { tokens.OAuth = signer })
	tokens.OAuth = &tokens.Signer{Key: make([]byte, tokens.KeyLen)}
	_, err := rand.Read(tokens.OAuth.Key)
	require.NoError(t, err)

	const scope = "mcp brands assets"
	b, other := testManagedBrand(t), testManagedBrand(t)
	db := entity.Db()
	impl := &sdkmcp.Implementation{Name: "events-test"}
	opt := Options{Files: &statusFiles{}}
	server := NewLibraryServer(impl, "ce", opt)
	require.NotContains(t, toolNames(t, connectServer(t, NewServer(impl, "ce", opt))), watchEventsTool)
	full := &entity.AgentPolicy{BrandUID: b.BrandUID, Assets: true, Briefs: true, Submit: true}
	token := brandKitToken(t, full, scope)
	session := connectAuthorized(t, server, token)
	peer := brandKitSession(t, server, &entity.AgentPolicy{BrandUID: b.BrandUID, Assets: true, Briefs: true, Submit: true}, scope)
	reader := brandKitSession(t, server, &entity.AgentPolicy{BrandUID: b.BrandUID, Assets: true}, "mcp assets")
	require.Contains(t, toolNames(t, session), watchEventsTool)
	require.Contains(t, toolNames(t, reader), watchEventsTool)
	deny := func(token *entity.Session) {
		t.Helper()
		active := connectAuthorized(t, server, token)
		require.NotContains(t, toolNames(t, active), watchEventsTool)
		campaignCall(t, active, watchEventsTool, watchInput{}, true)
	}
	deny(testUserSession(acl.RoleAdmin, 1, scope))
	deny(testClientSession("*"))
	deny(brandKitToken(t, nil, scope))
	deny(brandKitToken(t, &entity.AgentPolicy{BrandUID: b.BrandUID}, scope))
	deny(brandKitToken(t, &entity.AgentPolicy{BrandUID: b.BrandUID, Assets: true}, "mcp brands"))
	decision, scopes := AuthorizeTool(brandKitToken(t, nil, scope), watchEventsTool)
	require.Equal(t, ToolRefused, decision)
	require.Empty(t, scopes)

	now := entity.Now()
	stamp := now.AddDate(0, 0, -40)
	date := func(delta int) string { return now.AddDate(0, 0, delta).Format(time.DateOnly) }
	t.Cleanup(func() {
		require.NoError(t, entity.UnscopedDb().Where("brand_id IN ?", []string{b.BrandUID, other.BrandUID}).Delete(&entity.Campaign{}).Error)
	})
	briefs := []entity.Campaign{
		{BrandID: b.BrandUID, Slug: "shared", Brief: "private-brief", ShareBrief: true, Revision: 4, UpdatedAt: stamp},
		{BrandID: b.BrandUID, Slug: "unshared", Brief: "private-unshared", UpdatedAt: stamp},
		{BrandID: b.BrandUID, Slug: "blank", Brief: "\t\n ", ShareBrief: true, UpdatedAt: stamp},
		{BrandID: other.BrandUID, Slug: "other", Brief: "private-foreign", ShareBrief: true, UpdatedAt: stamp},
	}
	require.NoError(t, db.Create(&briefs).Error)
	asset := func(brand string, state entity.ApprovalState, delivery, start, end string) *entity.Asset {
		t.Helper()
		a := testDetailsAsset(t)
		a.BrandID, a.AssetTitle, a.ApprovalState = brand, "private-title", state
		a.Delivery, a.StartsAt, a.ExpiresAt = delivery, start, end
		a.CreatedBy, a.VersionUID = token.UserUID, rnd.GenerateUID(entity.AssetVersionUID)
		require.NoError(t, a.Save())
		require.NoError(t, db.Model(a).UpdateColumn("updated_at", stamp).Error)
		return a
	}
	approved := asset(b.BrandUID, entity.ApprovalStateApproved, entity.AssetDeliveryNoLinks, "", date(30))
	published := asset(b.BrandUID, entity.ApprovalStatePublished, "", "", date(31))
	asset(b.BrandUID, entity.ApprovalStateApproved, "", "", date(-1))
	asset(b.BrandUID, entity.ApprovalStateApproved, "", date(1), date(5))
	asset(b.BrandUID, entity.ApprovalStateApproved, entity.AssetDeliveryTeamOnly, "", date(2))
	asset(b.BrandUID, entity.ApprovalStateDraft, "", "", date(5))
	asset(other.BrandUID, entity.ApprovalStateApproved, "", "", date(1))
	deleted := asset(b.BrandUID, entity.ApprovalStateApproved, "", "", date(1))
	require.NoError(t, deleted.Delete())

	rejected := asset(b.BrandUID, entity.ApprovalStateRejected, "", "", "")
	v := entity.NewAssetVersion(rejected.AssetUID, rejected.Version)
	v.CreatedBy, v.VersionUID = token.UserUID, rejected.VersionUID
	require.NoError(t, v.Create())
	require.NoError(t, db.Create(&entity.AgentActivity{ClientUID: full.ClientUID, Action: "upload_asset", VersionUID: v.VersionUID, AssetUID: rejected.AssetUID, Outcome: "allowed"}).Error)
	decisionRow := &entity.AssetEvent{AssetID: rejected.AssetUID, Action: "rejected", Version: rejected.Version, CreatedAt: stamp, Note: "private-note", FeedbackGrantUID: token.AuthID}
	require.NoError(t, db.Create(decisionRow).Error)
	t.Cleanup(func() { require.NoError(t, db.Delete(decisionRow).Error) })

	t.Run("Current", func(t *testing.T) {
		out := campaignCall(t, session, watchEventsTool, watchInput{}, false)
		require.EqualValues(t, 5, out.Get("items.#").Int(), out.Raw)
		require.ElementsMatch(t, []string{approved.AssetUID, published.AssetUID}, []string{out.Get("items.0.uid").String(), out.Get("items.1.uid").String()})
		require.Equal(t, "brief", out.Get("items.2.topic").String())
		require.Equal(t, briefs[0].CampaignUID, out.Get("items.2.uid").String())
		require.EqualValues(t, 4, out.Get("items.2.revision").Int())
		require.Equal(t, "review", out.Get("items.3.topic").String())
		require.Equal(t, v.VersionUID, out.Get("items.3.version_uid").String())
		require.Equal(t, "rejected", out.Get("items.3.approval_state").String())
		require.Equal(t, "rights", out.Get("items.4.topic").String())
		require.Equal(t, date(30), out.Get("items.4.expires_at").String())
		require.Equal(t, approved.AssetUID, out.Get("items.4.uid").String())
		require.Equal(t, date(0)+"T00:00:00Z", out.Get("items.4.at").String())
		require.NotContains(t, out.Raw, token.AuthID)
		require.NotContains(t, out.Raw, full.ClientUID)
		require.False(t, out.Get("truncated").Bool())
		require.NotEmpty(t, out.Get("next_cursor").String())
	})
	t.Run("Isolation", func(t *testing.T) {
		out := campaignCall(t, reader, watchEventsTool, watchInput{}, false)
		require.EqualValues(t, 3, out.Get("items.#").Int())
		for _, topic := range []string{"brief", "review"} {
			campaignCall(t, reader, watchEventsTool, watchInput{Topics: []string{topic}}, true)
		}
		out = campaignCall(t, peer, watchEventsTool, watchInput{Topics: []string{"review"}}, false)
		require.Empty(t, out.Get("items").Array())
		for _, bad := range []watchInput{{Limit: -1}, {Topics: []string{"unknown"}}, {Topics: []string{"brief", "brief"}}, {Cursor: strings.Repeat("x", 513)}} {
			campaignCall(t, session, watchEventsTool, bad, true)
		}
	})
	t.Run("PageAndResume", func(t *testing.T) {
		first := campaignCall(t, session, watchEventsTool, watchInput{Limit: 1}, false)
		require.True(t, first.Get("truncated").Bool())
		in := watchInput{Cursor: first.Get("next_cursor").String(), Limit: 1}
		campaignCall(t, peer, watchEventsTool, in, true)
		campaignCall(t, session, watchEventsTool, watchInput{Cursor: in.Cursor, Topics: []string{"asset"}}, true)
		campaignCall(t, session, watchEventsTool, watchInput{Cursor: in.Cursor + "x"}, true)
		second := campaignCall(t, session, watchEventsTool, in, false)
		require.NotEqual(t, first.Get("items.0.uid").String(), second.Get("items.0.uid").String())
		require.Equal(t, second.Get("items").Raw, campaignCall(t, session, watchEventsTool, in, false).Get("items").Raw)
		tail := campaignCall(t, session, watchEventsTool, watchInput{Cursor: second.Get("next_cursor").String()}, false)
		require.EqualValues(t, 3, tail.Get("items.#").Int())
		require.False(t, tail.Get("truncated").Bool())
		next := campaignCall(t, session, watchEventsTool, watchInput{Cursor: tail.Get("next_cursor").String()}, false)
		require.Empty(t, next.Get("items").Array())
		require.NotEmpty(t, next.Get("next_cursor").String())
		require.NoError(t, db.Model(&briefs[0]).Update("revision", 5).Error)
		require.NoError(t, db.Model(&briefs[1]).Update("share_brief", true).Error)
		require.NoError(t, db.Model(published).Update("expires_at", date(10)).Error)
		require.Eventually(t, func() bool { return entity.Now().After(published.UpdatedAt) }, 2*time.Second, 20*time.Millisecond)
		changes := campaignCall(t, session, watchEventsTool, watchInput{Cursor: next.Get("next_cursor").String()}, false)
		require.EqualValues(t, 4, changes.Get("items.#").Int(), changes.Raw)
		require.Equal(t, published.AssetUID, changes.Get("items.0.uid").String())
		require.ElementsMatch(t, []string{briefs[0].CampaignUID, briefs[1].CampaignUID}, []string{changes.Get("items.1.uid").String(), changes.Get("items.2.uid").String()})
		require.Equal(t, "rights", changes.Get("items.3.topic").String())
	})
	t.Run("Calendar", func(t *testing.T) {
		ctx := context.WithValue(t.Context(), agentKey{}, full)
		yesterday := now.AddDate(0, 0, -1).Unix()
		rows, err := watchRows(ctx, token, "rights", watchCursor{From: yesterday, Until: now.Unix() + 1}, 5)
		require.NoError(t, err)
		require.NotEmpty(t, rows)
		var ids []string
		for _, row := range rows {
			ids = append(ids, row.UID)
		}
		require.Contains(t, ids, approved.AssetUID)
	})
	t.Run("Revocation", func(t *testing.T) {
		require.NoError(t, db.Model(rejected).Update("version_uid", rnd.GenerateUID(entity.AssetVersionUID)).Error)
		out := campaignCall(t, session, watchEventsTool, watchInput{Topics: []string{"review"}}, false)
		require.Empty(t, out.Get("items").Array())
		require.NoError(t, db.Model(full).Update("briefs", false).Error)
		campaignCall(t, session, watchEventsTool, watchInput{Topics: []string{"brief"}}, true)
		require.NoError(t, db.Model(full).Update("disabled", true).Error)
		require.NotContains(t, toolNames(t, session), watchEventsTool)
		campaignCall(t, session, watchEventsTool, watchInput{}, true)
		var logs []entity.AgentActivity
		require.NoError(t, db.Where("client_uid = ? AND action = ?", full.ClientUID, watchEventsTool).Find(&logs).Error)
		require.NotEmpty(t, logs)
		for _, activity := range logs {
			require.Empty(t, activity.AssetUID)
			require.Empty(t, activity.VersionUID)
		}
	})
}
