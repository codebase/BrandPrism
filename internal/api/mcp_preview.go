package api

import (
	"context"

	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/mcp"
)

// Preview reuses the authenticated list thumbnail decoder and never issues a file URL.
func (managedAgentFiles) Preview(ctx context.Context, s *entity.Session, p *entity.AgentPolicy, in mcp.AgentSource) ([]byte, error) {
	read := mcp.AgentRead{UID: in.UID, VersionUID: in.VersionUID}
	v, err := agentDownloadVersion(ctx, s, p, read)
	if err != nil || v.AssetType != entity.AssetTypeImage {
		return nil, errAgentFile
	}
	file, err := assetBlobContext(ctx, v)
	if err != nil {
		return nil, errAgentFile
	}
	defer file.Close()
	data := assetThumbnail(ctx, file, v)
	if len(data) == 0 || ctx.Err() != nil {
		return nil, errAgentFile
	}
	// An approval, delivery rule or current revision can change while the decoder is busy.
	current, err := agentDownloadVersion(ctx, s, p, read)
	if err != nil || current.FileHash != v.FileHash || current.FileSize != v.FileSize {
		return nil, errAgentFile
	}
	return data, nil
}
