package mcp

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"

	sdkmcp "github.com/modelcontextprotocol/go-sdk/mcp"
	"gorm.io/gorm"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/auth/tokens"
	"github.com/photoprism/photoprism/internal/entity"
)

const watchEventsTool = "watch_events"

type watchInput struct {
	Topics []string `json:"topics,omitempty" jsonschema:"Choose from asset, brief, review, rights. Omit for all permitted topics."`
	Cursor string   `json:"cursor,omitempty" jsonschema:"next_cursor from this agent's previous poll with the same topics"`
	Limit  int      `json:"limit,omitempty" jsonschema:"default 20, maximum 50"`
}

type watchEvent struct {
	Topic         string               `json:"topic"`
	UID           string               `gorm:"column:uid" json:"uid" jsonschema:"Campaign UID for brief, asset UID otherwise"`
	At            time.Time            `json:"at"`
	Revision      uint                 `json:"revision,omitempty"`
	VersionUID    string               `gorm:"column:version_uid" json:"version_uid,omitempty"`
	ApprovalState entity.ApprovalState `json:"approval_state,omitempty"`
	ExpiresAt     string               `json:"expires_at,omitempty"`
	StartsAt      string               `json:"-"`
}

type watchPage struct {
	Items      []watchEvent `json:"items"`
	NextCursor string       `json:"next_cursor"`
	Truncated  bool         `json:"truncated"`
}

// watchCursor fixes a half-open interval across pages. The database stores
// whole seconds, so only completed seconds can safely advance the checkpoint.
type watchCursor struct {
	From  int64
	Until int64
	Topic string
	UID   string
}

var errWatchCursor = errors.New("invalid or expired cursor for these topics")

// watchTopics checks the same grant and policy as the corresponding detail tools.
func watchTopics(ctx context.Context, req *sdkmcp.CallToolRequest, in []string) ([]string, error) {
	p, s := agentPolicy(ctx), RequestSession(req)
	if p == nil || p.Disabled || !p.Assets || !damAllowed(s) || !s.IsOAuthApp() || !s.IsRegistered() || !s.HasScope() || !s.SeesFullDetail(acl.ResourceAssets) {
		return nil, errAgentAccess
	}
	allowed := []string{"asset", "rights"}
	if decision, _ := authorizeToolAccess(s, campaignBriefTool); decision == ToolAllowed && agentPermits(p, campaignBriefTool) && campaignReader(ctx, req) != nil {
		allowed = append(allowed, "brief")
	}
	if decision, _ := authorizeToolAccess(s, submissionStatusTool); decision == ToolAllowed && agentPermits(p, submissionStatusTool) {
		allowed = append(allowed, "review")
	}
	if in == nil {
		in = allowed
	}
	if len(in) == 0 || len(in) > len(allowed) {
		return nil, errAgentAccess
	}
	slices.Sort(in)
	for i, topic := range in {
		if !slices.Contains(allowed, topic) || i > 0 && topic == in[i-1] {
			return nil, errAgentAccess
		}
	}
	return in, nil
}

// watchRows selects only the current visible projection, without brief text, notes or file metadata.
func watchRows(ctx context.Context, s *entity.Session, topic string, c watchCursor, limit int) ([]watchEvent, error) {
	p := agentPolicy(ctx)
	from, until := time.Unix(c.From, 0).UTC(), time.Unix(c.Until, 0).UTC()
	previous, end := from.Add(-time.Second), until.Add(-time.Second)
	lastDay, day := previous.Format(time.DateOnly), end.Format(time.DateOnly)
	var db *gorm.DB
	var uid string
	switch topic {
	case "brief":
		uid = "campaign_uid"
		db = brandCampaigns(ctx, p.BrandUID).Select("campaign_uid AS uid, revision, updated_at AS at").
			Where("share_brief = ? AND TRIM(REPLACE(REPLACE(REPLACE(brief, ?, ''), ?, ''), ?, '')) <> ''", true, "\t", "\n", "\r").
			Where("updated_at >= ? AND updated_at < ?", from, until)
	case "review":
		uid = "a.asset_uid"
		db = entity.CurrentAgentSubmissions(entity.Db().WithContext(ctx), p.BrandUID, time.Now().UTC().Format(time.DateOnly)).
			Where("g.grant_uid = ? AND p.client_uid = ? AND a.created_by = ?", s.AuthID, p.ClientUID, s.UserUID).
			Joins(`JOIN asset_events AS e ON e.asset_id = a.asset_uid AND e.version = a.version AND e.action = a.approval_state
				AND e.id = (SELECT MAX(d.id) FROM asset_events AS d WHERE d.asset_id = a.asset_uid AND d.version = a.version AND d.action IN ('approved','rejected'))`).
			Where("e.created_at >= ? AND e.created_at < ?", from, until).
			Select("a.asset_uid AS uid, a.version_uid, a.approval_state, e.created_at AS at")
	case "asset", "rights":
		uid = "asset_uid"
		db = managedAssets(ctx).Select("asset_uid AS uid, version_uid, approval_state, updated_at AS at, starts_at, expires_at").
			Where("updated_at < ? AND (starts_at IS NULL OR starts_at <= ?)", until, day)
		// An existing asset may enter its usage window or the 30-day reminder
		// window at midnight UTC without a database write.
		if topic == "rights" {
			db = db.Where("expires_at <> '' AND expires_at <= ?", end.AddDate(0, 0, 30).Format(time.DateOnly)).
				Where("(updated_at >= ? OR starts_at > ? OR expires_at > ?)", from, lastDay, previous.AddDate(0, 0, 30).Format(time.DateOnly))
		} else {
			db = db.Where("(updated_at >= ? OR starts_at > ?)", from, lastDay)
		}
	default:
		return nil, errAgentAccess
	}
	if topic == c.Topic {
		db = db.Where(uid+" > ?", c.UID)
	}
	var rows []watchEvent
	if err := db.Order(uid).Limit(limit).Find(&rows).Error; err != nil {
		return nil, errDAMQuery
	}
	for i := range rows {
		row := &rows[i]
		row.Topic = topic
		if start, err := time.Parse(time.DateOnly, row.StartsAt); err == nil && start.After(row.At) {
			row.At = start
		}
		if topic == "rights" {
			expiry, err := time.Parse(time.DateOnly, row.ExpiresAt)
			if err != nil {
				return nil, errDAMQuery
			}
			if reminder := expiry.AddDate(0, 0, -30); reminder.After(row.At) {
				row.At = reminder
			}
		} else {
			row.ExpiresAt = ""
		}
	}
	return rows, nil
}

// watchEvents returns a bounded page and signs the next checkpoint for this grant and topic set.
func watchEvents(ctx context.Context, req *sdkmcp.CallToolRequest, in watchInput) (*sdkmcp.CallToolResult, watchPage, error) {
	var out watchPage
	topics, err := watchTopics(ctx, req, in.Topics)
	if err != nil {
		return nil, out, err
	}
	limit, err := validateLimit(in.Limit)
	if err != nil {
		return nil, out, err
	}
	p, s := agentPolicy(ctx), RequestSession(req)
	purpose := strings.Join([]string{"watch-v1", p.ClientUID, p.BrandUID, s.AuthID, strings.Join(topics, ",")}, ":")
	now := entity.Now()
	var c watchCursor
	if in.Cursor != "" {
		raw, err := tokens.OAuth.VerifyValue(purpose, in.Cursor, now.Unix())
		data, decodeErr := base64.RawURLEncoding.DecodeString(raw)
		if err != nil || decodeErr != nil || json.Unmarshal(data, &c) != nil {
			return nil, out, errWatchCursor
		}
	}
	if c.Until == 0 {
		c.Until = now.Unix()
	}
	out.Items = make([]watchEvent, 0, limit+1)
	for _, topic := range topics {
		if topic < c.Topic || c.From >= c.Until {
			continue
		}
		rows, err := watchRows(ctx, s, topic, c, limit+1-len(out.Items))
		if err != nil {
			return nil, watchPage{}, err
		}
		out.Items = append(out.Items, rows...)
		if len(out.Items) > limit {
			out.Items = out.Items[:limit]
			out.Truncated = true
			last := out.Items[limit-1]
			c.Topic, c.UID = last.Topic, last.UID
			break
		}
	}
	if !out.Truncated {
		c = watchCursor{From: c.Until}
	}
	data, err := json.Marshal(c)
	if err != nil {
		return nil, watchPage{}, errWatchCursor
	}
	out.NextCursor = tokens.OAuth.SignValue(purpose, base64.RawURLEncoding.EncodeToString(data), now.AddDate(0, 0, 90).Unix())
	if out.NextCursor == "" {
		return nil, watchPage{}, errAgentAccess
	}
	return nil, out, nil
}

// registerWatchEvents exposes incremental polling to managed library clients.
func registerWatchEvents(server *sdkmcp.Server) {
	AddTool(server, assetAccess, &sdkmcp.Tool{
		Name: watchEventsTool, Annotations: readOnly(),
		Description: "Poll the assigned brand for shared brief revisions, your own review decisions, approved or published asset changes, and rights expiring within 30 UTC days. Omit cursor for current visible items. Changes coalesce to the latest visible state through the last complete second. Save next_cursor even for empty pages, repeat with the same topics while truncated, then poll periodically. Cursors expire after 90 days. Recheck details before acting.",
	}, watchEvents)
}
