//go:build no_tensorflow

package face

import (
	"testing"

	"github.com/stretchr/testify/require"
)

// TestFaceNetUnavailable ensures a missing native runtime cannot silently produce different embeddings.
func TestFaceNetUnavailable(t *testing.T) {
	require.False(t, TensorFlowCompiled)
	model := NewModel(ModelFaceNet, t.TempDir(), t.TempDir(), 160, nil, false)
	require.ErrorContains(t, model.Init(), "excludes TensorFlow")
	require.False(t, model.ModelLoaded())
	require.Nil(t, model.Run(nil))
	require.NoError(t, model.Close())
	disabled := NewModel(ModelFaceNet, t.TempDir(), t.TempDir(), 160, nil, true)
	require.NoError(t, disabled.Init())
}
