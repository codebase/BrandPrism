package api

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"runtime"

	"github.com/photoprism/photoprism/pkg/fs"
)

// socialStore is private to a single installation. It never writes credentials
// to options.yml, the database, ordinary backup exports or frontend settings.
type socialStore struct {
	dir     string
	version [32]byte
}

const (
	socialKey  = "provider.key"
	socialFile = "providers.enc"
	socialAAD  = "brandprism:sign-in:v1"
)

var errSocialStore = errors.New("sign-in settings unavailable")

// checkDir rejects redirected or shared private directories.
func (d *socialStore) checkDir() error {
	if !filepath.IsAbs(d.dir) {
		return errSocialStore
	}
	info, err := os.Lstat(d.dir)
	if err != nil {
		return err
	}
	if !info.IsDir() || (runtime.GOOS != "windows" && info.Mode().Perm()&0077 != 0) {
		return errSocialStore
	}
	return nil
}

// readSecret reads only owner-private regular files with a bounded size.
func (d *socialStore) readSecret(name string, limit int64) ([]byte, error) {
	path := filepath.Join(d.dir, name)
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > limit || (runtime.GOOS != "windows" && info.Mode().Perm()&0077 != 0) {
		return nil, errSocialStore
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	if opened, err := f.Stat(); err != nil || !os.SameFile(info, opened) {
		return nil, errSocialStore
	}
	raw, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil || int64(len(raw)) > limit {
		return nil, errSocialStore
	}
	return raw, nil
}

// aead creates a separate key only before the first save. Never replace a lost key.
func (d *socialStore) aead(create bool) (cipher.AEAD, error) {
	key, err := d.readSecret(socialKey, 32)
	if create && errors.Is(err, os.ErrNotExist) {
		key = make([]byte, 32)
		if _, err = rand.Read(key); err != nil {
			return nil, err
		}
		f, err := os.OpenFile(filepath.Join(d.dir, socialKey), os.O_WRONLY|os.O_CREATE|os.O_EXCL, fs.ModeSecretFile)
		if err != nil {
			return nil, err
		}
		if _, err = f.Write(key); err == nil {
			err = f.Sync()
		}
		if closeErr := f.Close(); err != nil || closeErr != nil {
			return nil, errSocialStore
		}
	} else if err != nil || len(key) != 32 {
		return nil, errSocialStore
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCMWithRandomNonce(block)
}

// load authenticates the entire provider map before any entry can take effect.
func (d *socialStore) load() (map[string]socialSetting, error) {
	if err := d.checkDir(); errors.Is(err, os.ErrNotExist) {
		return nil, nil
	} else if err != nil {
		return nil, err
	}
	raw, err := d.readSecret(socialFile, 64<<10)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	aead, err := d.aead(false)
	if err != nil {
		return nil, err
	}
	plain, err := aead.Open(nil, nil, raw, []byte(socialAAD))
	if err != nil {
		return nil, err
	}
	var settings map[string]socialSetting
	if err = json.Unmarshal(plain, &settings); err != nil || settings == nil {
		return nil, errSocialStore
	}
	d.version = sha256.Sum256(raw)
	return settings, nil
}

// save checks for an external replacement and only publishes a complete,
// authenticated document. A failed save leaves the active configuration intact.
func (d *socialStore) save(settings map[string]socialSetting) error {
	if !filepath.IsAbs(d.dir) {
		return errSocialStore
	}
	if err := os.MkdirAll(d.dir, fs.ModeDir&0700); err != nil {
		return err
	}
	current := socialStore{dir: d.dir}
	if _, err := current.load(); err != nil || current.version != d.version {
		return errSocialStore
	}
	aead, err := d.aead(d.version == [32]byte{})
	if err != nil {
		return err
	}
	plain, err := json.Marshal(settings)
	if err != nil {
		return err
	}
	raw := aead.Seal(nil, nil, plain, []byte(socialAAD))
	f, err := os.CreateTemp(d.dir, ".providers-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(raw); err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err != nil || closeErr != nil {
		return errSocialStore
	}
	if err = os.Rename(f.Name(), filepath.Join(d.dir, socialFile)); err != nil {
		return err
	}
	d.version = sha256.Sum256(raw)
	return nil
}
