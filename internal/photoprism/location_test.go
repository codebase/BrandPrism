package photoprism

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/pkg/geo/s2"
)

func TestMediaFile_Location(t *testing.T) {
	c := config.TestConfig()

	// Coordinate extraction and the cell cache are independent of geocoding.
	for name, prefix := range map[string]string{
		"iphone_7.heic":      "3554df45",
		"iphone_15_pro.heic": "",
		"iphone_xr.jpg":      "5ff871bf",
		"cat_brown.jpg":      "4799e4a5",
	} {
		t.Run(name, func(t *testing.T) {
			file, err := NewMediaFile(c.SamplesPath() + "/" + name)
			require.NoError(t, err)
			location, err := file.Location()
			require.NoError(t, err)
			require.NotEmpty(t, location.ID)
			assert.True(t, strings.HasPrefix(location.ID, s2.TokenPrefix+prefix))
			same, err := file.Location()
			require.NoError(t, err)
			assert.Same(t, location, same)
		})
	}
	t.Run("DogOrangeJpg", func(t *testing.T) {
		mediaFile, err := NewMediaFile(c.SamplesPath() + "/dog_orange.jpg")

		if err != nil {
			t.Fatal(err)
		}

		if _, err := mediaFile.Location(); err == nil {
			t.Fatal("mediaFile.Location() should return error")
		} else {
			assert.Equal(t, "media: found no latitude and longitude", err.Error())
		}
	})
	t.Run("RandomDocx", func(t *testing.T) {
		mediaFile, err := NewMediaFile(c.SamplesPath() + "/Random.docx")

		if err != nil {
			t.Fatal(err)
		}

		location, err := mediaFile.Location()

		assert.Error(t, err, "metadata: found no exif header in Random.docx")
		assert.Nil(t, location)
	})
}
