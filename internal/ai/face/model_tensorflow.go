//go:build !no_tensorflow

package face

import (
	"fmt"
	"image"
	"path"
	"path/filepath"
	"runtime/debug"

	tf "github.com/wamuir/graft/tensorflow"

	"github.com/photoprism/photoprism/internal/ai/tensorflow"
	"github.com/photoprism/photoprism/internal/thumb"
	"github.com/photoprism/photoprism/pkg/clean"
)

// TensorFlowCompiled reports whether the native FaceNet engine was linked.
const TensorFlowCompiled = true

type nativeModel = tf.SavedModel

// Close releases the TensorFlow session.
func (m *Model) Close() error {
	m.mutex.Lock()
	defer m.mutex.Unlock()

	if m.model == nil {
		return nil
	}

	err := m.model.Session.Close()
	m.model = nil

	return err
}

// loadModel loads the TensorFlow model.
func (m *Model) loadModel() error {
	// Use mutex to prevent the model from being loaded and
	// initialized twice by different indexing workers.
	m.mutex.Lock()
	defer m.mutex.Unlock()

	if m.ModelLoaded() {
		return nil
	}

	modelPath := path.Join(m.modelPath)

	log.Infof("faces: loading %s", clean.Log(filepath.Base(modelPath)))

	// Load model
	model, err := tf.LoadSavedModel(modelPath, m.modelTags, nil)

	if err != nil {
		return err
	}

	m.model = model

	return nil
}

// Run returns the face embeddings for an image.
func (m *Model) Run(img image.Image) Embeddings {
	defer tensorflow.MaybeCollectTensorMemory()

	// Create input tensor from image.
	tensor, err := imageToTensor(img, m.resolution)

	if err != nil {
		log.Errorf("faces: failed to convert image to tensor: %s", err)
	}

	// TODO: pre-whiten image as in facenet

	trainPhaseBoolTensor, err := tf.NewTensor(false)
	if err != nil {
		log.Errorf("faces: failed to create phase_train tensor: %s", err)
		return nil
	}

	output, err := m.model.Session.Run(
		map[tf.Output]*tf.Tensor{
			m.model.Graph.Operation("input").Output(0):       tensor,
			m.model.Graph.Operation("phase_train").Output(0): trainPhaseBoolTensor,
		},
		[]tf.Output{
			m.model.Graph.Operation("embeddings").Output(0),
		},
		nil)

	if err != nil {
		log.Errorf("faces: %s", err)
	}

	if len(output) < 1 {
		log.Errorf("faces: inference failed, no output")
	} else {
		return NewEmbeddings(output[0].Value().([][]float32))
	}

	return nil
}

func imageToTensor(img image.Image, resolution int) (tfTensor *tf.Tensor, err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("faces: %s (panic)\nstack: %s", r, debug.Stack())
		}
	}()

	if resolution <= 0 {
		return tfTensor, fmt.Errorf("faces: invalid model resolution")
	}

	// Resize the image only if its resolution does not match the model.
	if img.Bounds().Dx() != resolution || img.Bounds().Dy() != resolution {
		img = thumb.Resample(img, resolution, resolution, thumb.ResampleFillCenter)
	}

	var tfImage [1][][][3]float32

	for range resolution {
		tfImage[0] = append(tfImage[0], make([][3]float32, resolution))
	}

	for i := range resolution {
		for j := range resolution {
			r, g, b, _ := img.At(i, j).RGBA()
			tfImage[0][j][i][0] = convertValue(r)
			tfImage[0][j][i][1] = convertValue(g)
			tfImage[0][j][i][2] = convertValue(b)
		}
	}

	return tf.NewTensor(tfImage)
}

func convertValue(value uint32) float32 {
	return (float32(value>>8) - float32(127.5)) / float32(127.5)
}
