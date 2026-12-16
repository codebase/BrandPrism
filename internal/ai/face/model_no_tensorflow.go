//go:build no_tensorflow

package face

import (
	"errors"
	"image"
)

// TensorFlowCompiled reports whether the native FaceNet engine was linked.
const TensorFlowCompiled = false

type nativeModel struct{}

// Close is a no-op when native sessions are unavailable.
func (*Model) Close() error { return nil }

// loadModel rejects a request for FaceNet without substituting a different embedding space.
func (*Model) loadModel() error {
	return errors.New("faces: this build excludes TensorFlow, use the full image for FaceNet")
}

// Run returns no embeddings without the native engine.
func (*Model) Run(image.Image) Embeddings { return nil }
