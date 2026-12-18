package api

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/auth/acl"
	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/mutex"
	"github.com/photoprism/photoprism/pkg/fs"
	"github.com/photoprism/photoprism/pkg/http/header"
	"github.com/photoprism/photoprism/pkg/rnd"
)

func testUploadRoot(t *testing.T, dir string) *os.Root {
	t.Helper()
	root, err := os.OpenRoot(dir)
	require.NoError(t, err)
	t.Cleanup(func() { _ = root.Close() })
	return root
}

func TestUploadStagingRoot(t *testing.T) {
	t.Run("ExactToken", func(t *testing.T) {
		session := &entity.Session{RefID: "sess" + rnd.Base36(8)}
		assert.Equal(t, session.RefID+"ok_1-2", uploadBatchName(session, "ok_1-2"))
		for _, name := range []string{"ok.1", "ok/1", "ok:1", "ok\\1", "ok 1"} {
			assert.Empty(t, uploadBatchName(session, name))
		}
	})
	t.Run("UserDirectories", func(t *testing.T) {
		for _, level := range []string{"users", "owner", "uploads"} {
			uid := rnd.GenerateUID(entity.UserUID)
			dir := t.TempDir()
			link := filepath.Join(dir, fs.UsersDir)
			if level != "users" {
				link = filepath.Join(link, uid)
			}
			if level == "uploads" {
				link = filepath.Join(link, fs.UploadDir)
			}
			other := filepath.Join(filepath.Dir(link), "other")
			require.NoError(t, os.MkdirAll(other, 0o700))
			require.NoError(t, os.Symlink("other", link))
			for _, create := range []bool{false, true} {
				root, err := openUserUploads(dir, uid, create)
				assert.Nil(t, root)
				assert.ErrorIs(t, err, errUploadSymlink)
			}
			entries, err := os.ReadDir(other)
			require.NoError(t, err)
			assert.Empty(t, entries)
		}
	})
	t.Run("ReplacedBatch", func(t *testing.T) {
		parent := testUploadRoot(t, t.TempDir())
		root, err := openUploadDir(parent, "batch", true)
		require.NoError(t, err)
		defer root.Close()
		require.NoError(t, root.WriteFile("sample.jpg", []byte("original"), 0o600))
		require.NoError(t, parent.Rename("batch", "previous"))
		require.NoError(t, parent.Mkdir("batch", 0o700))
		require.NoError(t, parent.WriteFile("batch/sample.jpg", []byte("other"), 0o600))

		for _, name := range []string{".", "sample.jpg"} {
			_, err = stagedUploadPath(root, name)
			assert.ErrorIs(t, err, errUploadPath)
		}
		discardUnscreenedUploads(root, []string{"sample.jpg"})
		assert.False(t, isEmptyUploadDir(parent, root, "batch"))
		discardUpload(parent, root, "batch")
		_, err = root.Lstat("sample.jpg")
		assert.ErrorIs(t, err, os.ErrNotExist)
		stored, err := parent.ReadFile("batch/sample.jpg")
		require.NoError(t, err)
		assert.Equal(t, "other", string(stored))
	})
}

// TestUploadStagingRootRequests checks both multipart routes against temporary storage.
func TestUploadStagingRootRequests(t *testing.T) {
	app, router, conf := NewApiTest()
	options, mode, active := *conf.Options(), conf.AuthMode(), mutex.UserUploads.Load()
	t.Cleanup(func() {
		*conf.Options() = options
		conf.SetAuthMode(mode)
		mutex.UserUploads.Store(active)
	})
	conf.SetAuthMode(config.AuthModePasswd)
	conf.Options().StoragePath = t.TempDir()
	conf.Options().UploadAllow = "jpg"
	conf.Options().UploadNSFW = true
	UploadUserFiles(router)
	UploadUserAvatar(router)

	owner := newUpdateTestUser(t, acl.RoleAdmin, true)
	session := newUpdateTestAppPassword(t, owner, "*")
	payload := NewTestJpeg(t, 72, 54)
	upload := func(t *testing.T, route string) int {
		t.Helper()
		body, ctype, err := buildMultipart(map[string][]byte{"photo.jpg": payload})
		require.NoError(t, err)
		request := httptest.NewRequest(http.MethodPost, "/api/v1/users/"+owner.UserUID+"/"+route, body)
		request.Header.Set("Content-Type", ctype)
		header.SetAuthorization(request, session.AuthToken())
		response := httptest.NewRecorder()
		app.ServeHTTP(response, request)
		return response.Code
	}

	t.Run("LinkedBatch", func(t *testing.T) {
		parent, err := conf.UserUploadPath(owner.UserUID, "")
		require.NoError(t, err)
		token := rnd.Base36(10)
		other := filepath.Join(parent, "other")
		require.NoError(t, os.Mkdir(other, 0o700))
		require.NoError(t, os.Symlink("other", filepath.Join(parent, uploadBatchName(session, token))))
		assert.Equal(t, http.StatusBadRequest, upload(t, "upload/"+token))
		assert.NoFileExists(t, filepath.Join(other, "photo.jpg"))
	})
	t.Run("LinkedAvatar", func(t *testing.T) {
		parent, err := conf.UserUploadPath(owner.UserUID, "")
		require.NoError(t, err)
		other := filepath.Join(t.TempDir(), "avatar.jpg")
		require.NoError(t, os.WriteFile(other, []byte("other avatar"), 0o600))
		require.NoError(t, os.Symlink(other, filepath.Join(parent, "avatar.jpg")))
		assert.Equal(t, http.StatusBadRequest, upload(t, "avatar"))
		stored, err := os.ReadFile(other)
		require.NoError(t, err)
		assert.Equal(t, "other avatar", string(stored))
	})
	t.Run("ReplaceWithoutTruncation", func(t *testing.T) {
		token := rnd.Base36(10)
		dir, err := conf.UserUploadPath(owner.UserUID, uploadBatchName(session, token))
		require.NoError(t, err)
		other := filepath.Join(t.TempDir(), "photo.jpg")
		require.NoError(t, os.WriteFile(other, []byte("previous"), 0o600))
		require.NoError(t, os.Link(other, filepath.Join(dir, "photo.jpg")))
		require.Equal(t, http.StatusOK, upload(t, "upload/"+token))
		stored, err := os.ReadFile(other)
		require.NoError(t, err)
		assert.Equal(t, "previous", string(stored))
		stored, err = os.ReadFile(filepath.Join(dir, "photo.jpg"))
		require.NoError(t, err)
		assert.Equal(t, payload, stored)
	})
}
