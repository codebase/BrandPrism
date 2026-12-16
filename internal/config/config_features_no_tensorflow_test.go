//go:build no_tensorflow

package config

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/ai/face"
)

// TestTensorFlowExcluded checks that an override cannot enable a missing backend.
func TestTensorFlowExcluded(t *testing.T) {
	conf := NewMinimalTestConfig(t.TempDir())
	conf.options.DisableTensorFlow = false
	require.NoError(t, conf.InitCore())
	require.True(t, conf.DisableTensorFlow())
	require.Equal(t, face.ModelNone, conf.usableFaceModel(face.ModelFaceNet))
}
