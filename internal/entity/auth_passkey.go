package entity

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/go-webauthn/webauthn/webauthn"
	"gorm.io/gorm"

	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// Passkey stores a sealed WebAuthn public credential, never the device's private key.
type Passkey struct {
	ID         string     `gorm:"type:bytes;size:64;primaryKey;autoIncrement:false;not null" json:"id"`
	UserUID    string     `gorm:"column:user_uid;type:bytes;size:42;not null;index" json:"-" yaml:"-"`
	Name       string     `gorm:"size:64;not null" json:"name"`
	Credential []byte     `gorm:"not null" json:"-" yaml:"-"`
	Revision   string     `gorm:"type:bytes;size:64;not null" json:"-" yaml:"-"`
	CreatedAt  time.Time  `json:"createdAt"`
	LastUsedAt *time.Time `json:"lastUsedAt"`
}

// MaxPasskeys limits the number of discoverable credentials per user.
const MaxPasskeys = 10

// TableName returns the passkey storage table.
func (Passkey) TableName() string { return "auth_passkeys" }

// PasskeyStore isolates credential encryption from the application's signing operations.
type PasskeyStore struct {
	seal     cipher.AEAD
	proofKey []byte
}

// NewPasskeyStore derives a purpose-specific key from the persistent instance secret.
func NewPasskeyStore(secret []byte) (*PasskeyStore, error) {
	if len(secret) < sha256.Size {
		return nil, authn.ErrInvalidCredentials
	}
	key, err := hkdf.Key(sha256.New, secret, nil, "BrandPrism WebAuthn credential v1", 32)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	seal, err := cipher.NewGCMWithRandomNonce(block)
	if err != nil {
		return nil, err
	}
	proofKey, err := hkdf.Key(sha256.New, secret, nil, "BrandPrism WebAuthn registration v1", sha256.Size)
	if err != nil {
		return nil, err
	}
	return &PasskeyStore{seal: seal, proofKey: proofKey}, nil
}

// RegistrationProof binds a pending registration to this instance, user and
// password generation. The already-hashed verifier stays out of pending state.
func (s *PasskeyStore) RegistrationProof(pw *Password) [sha256.Size]byte {
	mac := hmac.New(sha256.New, s.proofKey)
	mac.Write([]byte(pw.UID + "\x00" + pw.Hash))
	return [sha256.Size]byte(mac.Sum(nil))
}

// associatedData binds the credential to its original account, ID and password generation.
func (key Passkey) associatedData(pw *Password) []byte {
	return []byte(key.UserUID + "\x00" + key.ID + "\x00" + pw.Hash)
}

// encode encrypts a verified credential and issues a new revision for compare-and-swap.
func (s *PasskeyStore) encode(key *Passkey, pw *Password, credential *webauthn.Credential) error {
	if credential == nil || len(credential.ID) == 0 || len(credential.PublicKey) == 0 || rnd.Sha256(credential.ID) != key.ID || !credential.Flags.UserVerified || credential.Authenticator.CloneWarning {
		return authn.ErrInvalidCredentials
	}
	data, err := json.Marshal(credential)
	if err != nil {
		return err
	}
	key.Credential = s.seal.Seal(nil, nil, data, key.associatedData(pw))
	key.Revision = rnd.Sha256(key.Credential)
	return nil
}

// decode authenticates the record before passing the public key to WebAuthn.
func (s *PasskeyStore) decode(key Passkey, pw *Password) (*webauthn.Credential, error) {
	data, err := s.seal.Open(nil, nil, key.Credential, key.associatedData(pw))
	var result webauthn.Credential
	if err != nil || json.Unmarshal(data, &result) != nil || rnd.Sha256(result.ID) != key.ID || rnd.Sha256(key.Credential) != key.Revision {
		return nil, authn.ErrInvalidCredentials
	}
	return &result, nil
}

// Create locks the credential owner while checking the password generation and per-user limit.
func (s *PasskeyStore) Create(uid, name string, proof [sha256.Size]byte, credential *webauthn.Credential) (*Passkey, error) {
	name = strings.TrimSpace(name)
	if credential == nil || rnd.InvalidUID(uid, UserUID) || name == "" || utf8.RuneCountInString(name) > 64 || strings.IndexFunc(name, unicode.IsControl) != -1 {
		return nil, authn.ErrInvalidCredentials
	}
	key := Passkey{ID: rnd.Sha256(credential.ID), UserUID: uid, Name: name}
	err := Db().Transaction(func(tx *gorm.DB) error {
		pw, err := socialCredential(tx, uid, true)
		if err != nil {
			return err
		}
		current := s.RegistrationProof(pw)
		if subtle.ConstantTimeCompare(current[:], proof[:]) != 1 {
			return authn.ErrInvalidCredentials
		}
		var count int64
		if err = tx.Model(&Passkey{}).Where("user_uid = ?", uid).Count(&count).Error; err != nil {
			return err
		}
		if count >= MaxPasskeys {
			return authn.ErrInvalidCredentials
		}
		if err = s.encode(&key, pw, credential); err != nil {
			return err
		}
		return tx.Create(&key).Error
	})
	if err != nil {
		return nil, err
	}
	return &key, nil
}

// List includes only metadata unless exclusion descriptors are requested for registration.
func (s *PasskeyStore) List(uid string, forRegistration bool) ([]Passkey, webauthn.Credentials, error) {
	if rnd.InvalidUID(uid, UserUID) {
		return nil, nil, authn.ErrInvalidCredentials
	}
	keys := []Passkey{}
	query := Db().Where("user_uid = ?", uid).Order("created_at desc").Limit(MaxPasskeys)
	if !forRegistration {
		query = query.Omit("Credential", "Revision")
	}
	if err := query.Find(&keys).Error; err != nil {
		return nil, nil, err
	}
	if !forRegistration {
		return keys, nil, nil
	}
	pw, err := socialCredential(Db(), uid, false)
	if err != nil {
		return nil, nil, err
	}
	var exclude webauthn.Credentials
	for _, key := range keys {
		// An old record can no longer be decrypted after an instance key rotation.
		// Keep it removable without blocking a fresh registration.
		if credential, err := s.decode(key, pw); err == nil {
			exclude = append(exclude, *credential)
		}
	}
	return keys, exclude, nil
}

// Find returns one current credential and validates the owner's password generation.
func (s *PasskeyStore) Find(id string) (*Passkey, *webauthn.Credential, error) {
	if len(id) != 64 || !rnd.IsHex(id) {
		return nil, nil, authn.ErrInvalidCredentials
	}
	var key Passkey
	if err := Db().Where("id = ?", id).Take(&key).Error; err != nil {
		return nil, nil, err
	}
	pw, err := socialCredential(Db(), key.UserUID, false)
	if err != nil {
		return nil, nil, err
	}
	credential, err := s.decode(key, pw)
	if err != nil {
		return nil, nil, err
	}
	return &key, credential, nil
}

// Advance persists the new authenticator flags and counter only for a current, unrevoked credential.
func (s *PasskeyStore) Advance(key Passkey, credential *webauthn.Credential) (string, error) {
	old := key.Revision
	err := Db().Transaction(func(tx *gorm.DB) error {
		pw, err := socialCredential(tx, key.UserUID, true)
		if err != nil {
			return err
		}
		if _, err = s.decode(key, pw); err != nil {
			return err
		}
		if err = s.encode(&key, pw, credential); err != nil {
			return err
		}
		result := tx.Model(&Passkey{}).Where("id = ? AND user_uid = ? AND revision = ?", key.ID, key.UserUID, old).
			Updates(Values{"credential": key.Credential, "revision": key.Revision, "last_used_at": time.Now().UTC()})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return authn.ErrInvalidCredentials
		}
		return nil
	})
	return key.Revision, err
}

// Delete removes exactly one credential owned by this account.
func (s *PasskeyStore) Delete(uid, id string) error {
	if rnd.InvalidUID(uid, UserUID) || len(id) != 64 || !rnd.IsHex(id) {
		return authn.ErrInvalidCredentials
	}
	result := Db().Where("user_uid = ? AND id = ?", uid, id).Delete(&Passkey{})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return authn.ErrInvalidCredentials
	}
	return nil
}

// deletePasskeys removes all credentials when replacing a password or removing an account.
func deletePasskeys(tx *gorm.DB, userUID string) error {
	if rnd.InvalidUID(userUID, UserUID) {
		return authn.ErrInvalidCredentials
	}
	return tx.Where("user_uid = ?", userUID).Delete(&Passkey{}).Error
}

// Enrolled allows the sign-in page to hide passkey login until the first enrollment.
func (s *PasskeyStore) Enrolled() bool {
	var ids []string
	return Db().Model(&Passkey{}).Limit(1).Pluck("id", &ids).Error == nil && len(ids) > 0
}
