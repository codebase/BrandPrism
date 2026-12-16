package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// TestAssetBatchAndCursor exercises scoped paging, stale revisions and partial failures.
func TestAssetBatchAndCursor(t *testing.T) {
	app, r, conf := NewApiTest()
	prepareConfigOptionsSuccessTest(t, conf)
	conf.Options().ReadOnly = false
	prior := conf.Settings().Features.Edit
	conf.Settings().Features.Edit = true
	t.Cleanup(func() { conf.Settings().Features.Edit = prior })
	SearchAssets(r)
	UpdateAsset(r)
	UpdateAssetBatch(r)
	anonymous := PerformRequestWithBody(app, "PUT", "/api/v1/assets/batch", "{}")
	require.Contains(t, []int{401, 403}, anonymous.Code)
	token := AuthenticateAdmin(app, r)
	require.NotEmpty(t, token)
	deleteSessionOnCleanup(t, token)
	req := func(method, path, data string) *httptest.ResponseRecorder {
		rr := httptest.NewRecorder()
		request := httptest.NewRequest(method, "/api/v1/assets"+path, strings.NewReader(data))
		request.Header.Set("Content-Type", "application/json")
		header.SetAuthorization(request, token)
		app.ServeHTTP(rr, request)
		return rr
	}
	marker := rnd.GenerateUID(entity.AssetUID)
	at := time.Now().UTC().Truncate(time.Second)
	files := make([]*entity.Asset, 3)
	for i := range files {
		a := entity.NewAsset(entity.AssetTypeImage)
		a.AssetTitle = "Lookbook " + marker
		a.FileName = "file.png"
		a.VersionUID = rnd.GenerateUID(entity.AssetVersionUID)
		a.Version = 1
		a.ApprovalState = entity.ApprovalStateApproved
		a.UpdatedAt = at
		a.MimeType = "image/png"
		require.NoError(t, a.Create())
		files[i] = a
		t.Cleanup(func() {
			entity.UnscopedDb().Where("asset_id = ?", a.AssetUID).Delete(&entity.AssetEvent{})
			entity.UnscopedDb().Delete(a)
		})
	}
	path := "?count=2&q=" + marker
	first := req("GET", path, "")
	require.Equal(t, 200, first.Code, first.Body.String())
	cursor := first.Header().Get("X-Next-Cursor")
	require.NotEmpty(t, cursor)
	var rows []assetResponse
	require.NoError(t, json.Unmarshal(first.Body.Bytes(), &rows))
	require.Len(t, rows, 2)
	require.Equal(t, files[2].AssetUID, rows[0].AssetUID)
	page := "&cursor=" + url.QueryEscape(cursor)
	next := req("GET", path+page, "")
	require.Equal(t, 200, next.Code, next.Body.String())
	require.Empty(t, next.Header().Get("X-Next-Cursor"))
	require.NoError(t, json.Unmarshal(next.Body.Bytes(), &rows))
	require.Len(t, rows, 1)
	require.Equal(t, files[0].AssetUID, rows[0].AssetUID)
	require.JSONEq(t, next.Body.String(), req("GET", path+"&offset=2", "").Body.String())
	for _, bad := range []string{path + "&cursor=oops", path + page + page, path + page + "&offset=1", path + "x" + page, path + page + "&options_for=bad", path + "&cursor=" + strings.Repeat("z", 513)} {
		require.Equal(t, 400, req("GET", bad, "").Code, bad)
	}
	one := fmt.Sprintf(`{"UID":%q,"Version":1,"Keywords":"summer"}`, files[0].AssetUID)
	for _, bad := range []string{`{"Items":[]}`, `{"Items":[` + one + "," + one + "]}", `{"Items":[` + strings.Replace(one, "Keywords", "ApprovalState", 1) + "]}", `{"Items":[` + strings.Replace(one, ":1,", ":0,", 1) + "]}", `{"Items":[` + one + "]}{}"} {
		require.Equal(t, 400, req("PUT", "/batch", bad).Code, bad)
	}
	require.Empty(t, entity.FindAsset(files[0].AssetUID).Keywords)
	many := make([]string, 51)
	for i := range many {
		many[i] = strings.Replace(one, files[0].AssetUID, rnd.GenerateUID(entity.AssetUID), 1)
	}
	require.Equal(t, 400, req("PUT", "/batch", `{"Items":[`+strings.Join(many, ",")+"]}").Code)
	require.Equal(t, 400, req("PUT", "/batch", `{"Items":[`+strings.Replace(one, "summer", strings.Repeat("a", 512<<10), 1)+"]}").Code)
	payload := fmt.Sprintf(`{"Items":[%s,{"UID":%q,"Version":2,"Keywords":"old"},{"UID":%q,"Version":1,"Keywords":"missing"}]}`, one, files[1].AssetUID, marker)
	saved := req("PUT", "/batch", payload)
	require.Equal(t, 200, saved.Code, saved.Body.String())
	var reply assetBatchResponse
	require.NoError(t, json.Unmarshal(saved.Body.Bytes(), &reply))
	require.Equal(t, []assetBatchResult{{files[0].AssetUID, 200}, {files[1].AssetUID, 409}, {marker, 404}}, reply.Results)
	require.Equal(t, "summer", entity.FindAsset(files[0].AssetUID).Keywords)
	require.Equal(t, entity.ApprovalStateDraft, entity.FindAsset(files[0].AssetUID).ApprovalState)
	require.Equal(t, entity.ApprovalStateApproved, entity.FindAsset(files[1].AssetUID).ApprovalState)
	require.Empty(t, entity.FindAsset(files[1].AssetUID).Keywords)
	conf.Options().ReadOnly = true
	require.Equal(t, 403, req("PUT", "/batch", payload).Code)
}

// TestAssetEditStatus checks the batch error boundary.
func TestAssetEditStatus(t *testing.T) {
	for err, expected := range map[error]int{nil: 200, errAssetInput: 400, errAssetDenied: 403, gorm.ErrRecordNotFound: 404, errAssetConflict: 409, errors.New("private"): 500} {
		require.Equal(t, expected, assetEditStatus(err))
	}
}
