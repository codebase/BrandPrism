package api

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"math"
	"net/url"
	"time"

	"github.com/photoprism/photoprism/internal/entity"
)

// assetPosition is a continuation of a filtered, descending modification-time scan.
// It conveys no permissions. Each page reapplies the current user's visibility rules.
type assetPosition struct {
	At     time.Time
	ID     uint
	Filter [32]byte
}

// assetFilterDigest binds a position to the filter while allowing a different page size.
func assetFilterDigest(values url.Values) [32]byte {
	filters := make(url.Values, len(values))
	for name, v := range values {
		if name != "cursor" && name != "offset" && name != "count" {
			filters[name] = v
		}
	}
	return sha256.Sum256([]byte(filters.Encode()))
}

// assetCursor encodes the last returned row, including its unique tie breaker.
func assetCursor(a entity.Asset, values url.Values) string {
	raw, err := json.Marshal(assetPosition{At: a.UpdatedAt, ID: a.ID, Filter: assetFilterDigest(values)})
	if err != nil {
		return ""
	}
	return base64.RawURLEncoding.EncodeToString(raw)
}

// readAssetCursor rejects oversized, malformed or mismatched positions.
func readAssetCursor(raw string, values url.Values) (assetPosition, error) {
	var pos assetPosition
	if len(raw) > 512 {
		return pos, errAssetInput
	}
	data, err := base64.RawURLEncoding.Strict().DecodeString(raw)
	if err != nil || json.Unmarshal(data, &pos) != nil || pos.ID == 0 || uint64(pos.ID) > math.MaxInt64 || pos.At.IsZero() || pos.Filter != assetFilterDigest(values) {
		return pos, errAssetInput
	}
	return pos, nil
}
