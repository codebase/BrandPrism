package face

import (
	"sync"

	"github.com/photoprism/photoprism/internal/ai/tensorflow"
	"github.com/photoprism/photoprism/internal/thumb/crop"
)

// Model is a wrapper for the TensorFlow Facenet model.
type Model struct {
	model      *nativeModel
	name       ModelName
	modelPath  string
	cachePath  string
	resolution int
	dims       int
	modelTags  []string
	disabled   bool
	mutex      sync.Mutex
}

// NewModel returns a new TensorFlow Facenet instance.
func NewModel(name ModelName, modelPath, cachePath string, resolution int, meta *tensorflow.ModelInfo, disabled bool) *Model {
	if name == "" {
		name = ModelFaceNet
	}

	if resolution == 0 {
		resolution = CropSize.Width
	}

	if meta == nil {
		meta = new(tensorflow.ModelInfo)
	}

	if len(meta.Tags) == 0 {
		meta.Tags = []string{"serve"}
	}

	return &Model{
		name:       name,
		modelPath:  modelPath,
		cachePath:  cachePath,
		resolution: resolution,
		dims:       modelDims(name, meta),
		modelTags:  meta.Tags,
		disabled:   disabled,
	}
}

// modelDims returns the embedding length of a TensorFlow model, preferring the graph
// metadata so custom models configured in vision.yml report their own vector length.
func modelDims(name ModelName, meta *tensorflow.ModelInfo) int {
	if meta.Output != nil && meta.Output.NumOutputs > 0 {
		return int(meta.Output.NumOutputs)
	}

	if info := FindEmbeddingModel(name); info != nil {
		return info.Dims
	}

	return len(NullEmbedding)
}

// ModelName returns the name of the embedding model.
func (m *Model) ModelName() ModelName {
	return m.name
}

// Dims returns the length of the embeddings the model produces.
func (m *Model) Dims() int {
	return m.dims
}

// CropSize returns the input width and height the model expects.
func (m *Model) CropSize() (width, height int) {
	return m.resolution, m.resolution
}

// Aligned reports whether the model requires landmark-aligned crops.
func (m *Model) Aligned() bool {
	return false
}

// Detect runs the detection and facenet algorithms over the provided source image.
func (m *Model) Detect(fileName string, minSize int, cacheCrop bool, expected int) (faces Faces, err error) {
	faces, err = Detect(fileName, minSize)

	if err != nil {
		return faces, err
	}

	// Skip FaceNet?
	if m.disabled {
		return faces, nil
	} else if c := len(faces); c == 0 || expected > 0 && c == expected {
		return faces, nil
	}

	err = m.loadModel()

	if err != nil {
		return faces, err
	}

	for i, f := range faces {
		if f.Area.Col == 0 && f.Area.Row == 0 {
			continue
		}

		if img, _, _, imgErr := crop.ImageFromThumb(fileName, f.CropArea(), CropSize, cacheCrop); imgErr != nil {
			log.Errorf("faces: failed to decode image: %s", imgErr)
		} else if embeddings := m.Run(img); !embeddings.Empty() {
			faces[i].Embeddings = embeddings
		}
	}

	return faces, nil
}

// Init initializes tensorflow models if not disabled.
func (m *Model) Init() (err error) {
	if m.disabled {
		return nil
	}

	return m.loadModel()
}

// ModelLoaded tests if the TensorFlow model is loaded.
func (m *Model) ModelLoaded() bool {
	return m.model != nil
}
