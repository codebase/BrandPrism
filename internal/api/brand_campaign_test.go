package api

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/rnd"
)

func TestBrandCampaignDetail(t *testing.T) {
	app, router, conf := NewApiTest()
	prepareConfigOptionsSuccessTest(t, conf)
	conf.Options().ReadOnly = false
	edit := conf.Settings().Features.Edit
	t.Cleanup(func() { conf.Settings().Features.Edit = edit })
	conf.Settings().Features.Edit = true
	Brands(router)
	SearchAssets(router)
	admin := AuthenticateAdmin(app, router)
	require.NotEmpty(t, admin)
	deleteSessionOnCleanup(t, admin)
	account := func(role acl.Role) *entity.Session {
		t.Helper()
		u := entity.NewUser()
		u.UserName, u.UserRole, u.CanLogin = rnd.GenerateUID(entity.UserUID), role.String(), true
		require.NoError(t, u.Create())
		t.Cleanup(func() {
			db := entity.UnscopedDb()
			db.Delete(&entity.UserSettings{}, "user_uid = ?", u.UserUID)
			db.Delete(&entity.UserDetails{}, "user_uid = ?", u.UserUID)
			db.Delete(u)
		})
		s := entity.NewSession(3600, 0).SetUser(u).SetGrantType(authn.GrantPassword)
		require.NoError(t, s.Create())
		t.Cleanup(func() { _ = s.Delete() })
		return s
	}
	member, reviewer := account(acl.RoleContributor), account(acl.RoleReviewer)
	type body = map[string]any
	send := func(token, method, path string, fields body, want int) []byte {
		t.Helper()
		raw, err := json.Marshal(fields)
		require.NoError(t, err)
		r := httptest.NewRequest(method, path, bytes.NewReader(raw))
		r.Header.Set(header.ContentType, "application/json")
		if token != "" {
			header.SetAuthorization(r, token)
		}
		w := httptest.NewRecorder()
		app.ServeHTTP(w, r)
		require.Equal(t, want, w.Code, w.Body.String())
		if strings.HasPrefix(path, "/api/v1/brands/") && want == 200 {
			require.Contains(t, w.Header().Get("Cache-Control"), "no-store")
		}
		return w.Body.Bytes()
	}
	newBrand := func() *entity.Brand {
		t.Helper()
		b := entity.NewBrand("Campaign test", rnd.GenerateUID(entity.BrandUID))
		require.NoError(t, b.Create())
		t.Cleanup(func() {
			entity.UnscopedDb().Where("brand_id = ?", b.BrandUID).Delete(&entity.Campaign{})
			entity.UnscopedDb().Delete(b)
		})
		return b
	}
	b, other := newBrand(), newBrand()
	base := "/api/v1/brands/" + b.BrandUID
	root := base + "/campaigns"
	var original entity.Campaign
	require.NoError(t, json.Unmarshal(send(admin, "POST", root, body{"Name": "Homepage"}, 201), &original))
	require.Equal(t, uint(1), original.Revision)
	send(admin, "POST", root, body{"Name": "Archive"}, 201)
	send(admin, "POST", "/api/v1/brands/"+other.BrandUID+"/campaigns", body{"Name": "Launch"}, 201)
	route := root + "/" + original.CampaignUID
	read := func(token string) campaignDetail {
		t.Helper()
		var data campaignDetail
		require.NoError(t, json.Unmarshal(send(token, "GET", route, nil, 200), &data))
		return data
	}
	require.Equal(t, campaignDetail{UID: original.CampaignUID, BrandID: b.BrandUID, Name: "Homepage", Revision: 1}, read(admin))
	send("", "GET", route, nil, 401)
	wrong := "/api/v1/brands/" + other.BrandUID + "/campaigns/" + original.CampaignUID
	send(admin, "GET", wrong, nil, 404)
	send(admin, "GET", root+"/invalid", nil, 404)
	input := func() body {
		return body{"Name": " Launch ", "Revision": 1, "Brief": "  New creative\r\nTeam review.  ", "DueDate": "2028-02-29", "ShareBrief": true}
	}
	send(admin, "PUT", wrong, input(), 404)
	for _, key := range []string{"Name", "Brief", "DueDate", "Revision", "ShareBrief"} {
		edit := input()
		delete(edit, key)
		send(admin, "PUT", route, edit, 400)
	}
	for k, values := range map[string][]any{
		"BrandID": {other.BrandUID}, "CreatedBy": {"other"}, "Name": {" ", "-", "Line\nbreak", strings.Repeat("A", 161)},
		"Brief":   {"   ", strings.Repeat("x", 4097), "text\x00", "text\u202E"},
		"DueDate": {"2027-02-29", "12/01/2027", "0000-01-01", "2028-1-5"}, "Revision": {0}, "ShareBrief": {nil, "yes"},
	} {
		for _, value := range values {
			edit := input()
			edit[k] = value
			send(admin, "PUT", route, edit, 400)
		}
	}
	for _, token := range []string{member.AuthToken(), reviewer.AuthToken()} {
		send(token, "PUT", route, input(), 403)
	}
	collision := input()
	collision["Name"] = "ARCHIVE"
	send(admin, "PUT", route, collision, 409)
	require.Equal(t, uint(1), read(admin).Revision)

	// Compare counts against the actual library endpoint as each caller.
	add := func(state entity.ApprovalState) *entity.Asset {
		t.Helper()
		a := entity.NewAsset(entity.AssetTypeImage)
		a.ApprovalState, a.BrandID, a.CampaignID = state, b.BrandUID, original.CampaignUID
		a.Version, a.VersionUID = 1, rnd.GenerateUID(entity.AssetVersionUID)
		require.NoError(t, a.Create())
		t.Cleanup(func() { entity.UnscopedDb().Delete(a) })
		return a
	}
	own := add(entity.ApprovalStateDraft)
	own.CreatedBy = member.UserUID
	require.NoError(t, own.Save())
	add(entity.ApprovalStateDraft)
	add(entity.ApprovalStateReview)
	add(entity.ApprovalStateApproved)
	add(entity.ApprovalStateRejected)
	expired := add(entity.ApprovalStateApproved)
	expired.ExpiresAt = "2001-01-01"
	require.NoError(t, expired.Save())
	outsider := add(entity.ApprovalStateApproved)
	outsider.BrandID = other.BrandUID
	require.NoError(t, outsider.Save())
	require.NoError(t, add(entity.ApprovalStateApproved).Delete())

	updated := send(admin, "PUT", route, input(), 200)
	var detail campaignDetail
	require.NoError(t, json.Unmarshal(updated, &detail))
	require.Equal(t, "Launch", detail.Name)
	require.Equal(t, original.CampaignUID, detail.UID)
	require.Equal(t, "New creative\nTeam review.", detail.Brief)
	require.True(t, detail.ShareBrief)
	require.Equal(t, "2028-02-29", detail.DueDate)
	require.Equal(t, uint(2), detail.Revision)
	require.Equal(t, detail, read(admin))
	send(admin, "PUT", route, input(), 409)
	for _, tc := range []struct {
		token string
		want  campaignCounts
	}{
		{admin, campaignCounts{Total: 6, Draft: 2, InReview: 1, Approved: 2, Rejected: 1}},
		{member.AuthToken(), campaignCounts{Total: 2, Draft: 1, Approved: 1}},
		{reviewer.AuthToken(), campaignCounts{Total: 2, InReview: 1, Approved: 1}},
	} {
		visible := read(tc.token)
		require.Equal(t, tc.want, visible.Counts)
		var rows []assetResponse
		require.NoError(t, json.Unmarshal(send(tc.token, "GET", "/api/v1/assets?brand_id="+b.BrandUID+"&campaign_id="+original.CampaignUID, nil, 200), &rows))
		require.Len(t, rows, int(tc.want.Total))
		require.Equal(t, original.CampaignUID, rows[0].CampaignID)
	}
	for _, path := range []string{base, "/api/v1/brands?count=1000"} {
		data := string(send(admin, "GET", path, nil, 200))
		require.Contains(t, data, original.CampaignUID)
		require.Contains(t, data, "Launch")
		for _, private := range []string{"Team review.", "2028-02-29", "ShareBrief"} {
			require.NotContains(t, data, private)
		}
	}
	// Revocation keeps text available to humans. Clearing fields writes zero values.
	editData := input()
	editData["Revision"], editData["ShareBrief"] = 2, false
	send(admin, "PUT", route, editData, 200)
	require.False(t, read(admin).ShareBrief)
	require.Equal(t, detail.Brief, read(reviewer.AuthToken()).Brief)
	editData["Revision"], editData["Brief"], editData["DueDate"] = 3, "", ""
	send(admin, "PUT", route, editData, 200)
	empty := read(admin)
	require.Empty(t, empty.Brief)
	require.Empty(t, empty.DueDate)
	require.Equal(t, uint(4), empty.Revision)
	conf.Options().ReadOnly = true
	send(admin, "PUT", route, input(), 403)
	require.Equal(t, empty, read(admin))
	conf.Options().ReadOnly = false
	require.NoError(t, b.Delete())
	send(admin, "GET", route, nil, 404)
	send(admin, "PUT", route, input(), 404)
}
