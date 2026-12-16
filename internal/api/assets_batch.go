package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/rnd"
)

type assetBatchRequest struct {
	Items []struct {
		UID        string  `json:"UID" binding:"required"`
		Version    int     `json:"Version" binding:"required" minimum:"1"`
		BrandID    *string `json:"BrandID,omitempty"`
		CampaignID *string `json:"CampaignID,omitempty"`
		Keywords   *string `json:"Keywords,omitempty"`
	} `json:"Items" binding:"required" minItems:"1" maxItems:"50"`
}

type assetBatchResult struct {
	UID    string `json:"UID"`
	Status int    `json:"Status"`
}

type assetBatchResponse struct {
	Results []assetBatchResult `json:"Results"`
}

// assetEditStatus returns a per-item HTTP status without leaking database errors.
func assetEditStatus(err error) int {
	switch {
	case err == nil:
		return http.StatusOK
	case errors.Is(err, gorm.ErrRecordNotFound):
		return http.StatusNotFound
	case errors.Is(err, errAssetConflict), errors.Is(err, gorm.ErrDuplicatedKey):
		return http.StatusConflict
	case errors.Is(err, errAssetDenied):
		return http.StatusForbidden
	case errors.Is(err, errAssetInput):
		return http.StatusBadRequest
	default:
		return http.StatusInternalServerError
	}
}

// UpdateAssetBatch applies bounded, independently committed edits in input order.
//
// @Summary Change brands, campaigns or keywords for up to 50 managed assets
// @Tags Assets
// @Accept json
// @Produce json
// @Description Each result contains UID and HTTP Status in input order. Saved items are committed independently. Refresh before retrying an interrupted batch.
// @Param batch body assetBatchRequest true "Edits with expected revision numbers"
// @Success 200 {object} assetBatchResponse
// @Failure 400 {object} i18n.Response
// @Failure 403 {object} i18n.Response
// @Router /api/v1/assets/batch [put]
func UpdateAssetBatch(router *gin.RouterGroup) {
	router.PUT("/assets/batch", func(c *gin.Context) {
		s := assetSession(c, acl.ActionView)
		if s == nil || featureEdit.Disabled(c, s) {
			return
		}
		if !assetGrant(s, acl.ActionUpdate) {
			AbortForbidden(c)
			return
		}
		var batch assetBatchRequest
		dec := json.NewDecoder(http.MaxBytesReader(c.Writer, c.Request.Body, 512<<10))
		dec.DisallowUnknownFields()
		if dec.Decode(&batch) != nil || dec.Decode(new(any)) != io.EOF || len(batch.Items) == 0 || len(batch.Items) > 50 {
			assetError(c, errAssetInput)
			return
		}
		seen := make(map[string]bool, len(batch.Items))
		for _, item := range batch.Items {
			if !rnd.IsUID(item.UID, entity.AssetUID) || item.Version < 1 || seen[item.UID] || (item.BrandID == nil && item.CampaignID == nil && item.Keywords == nil) {
				assetError(c, errAssetInput)
				return
			}
			seen[item.UID] = true
		}
		out := assetBatchResponse{Results: make([]assetBatchResult, len(batch.Items))}
		for i, item := range batch.Items {
			if c.Request.Context().Err() != nil {
				return
			}
			edit := assetEdit{Version: item.Version, assetFields: assetFields{BrandID: item.BrandID, CampaignID: item.CampaignID, Keywords: item.Keywords}}
			err := applyAssetEdit(s, item.UID, edit, acl.ActionUpdate)
			out.Results[i] = assetBatchResult{UID: item.UID, Status: assetEditStatus(err)}
		}
		c.JSON(http.StatusOK, out)
	})
}
