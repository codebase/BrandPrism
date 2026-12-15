package entity

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/rnd"
)

// SocialLink binds a verified provider identity to one existing local account.
// The provider subject, email address and upstream tokens are never stored.
type SocialLink struct {
	Digest    string    `gorm:"type:bytes;size:64;primaryKey;autoIncrement:false;not null" json:"-" yaml:"-"`
	UserUID   string    `gorm:"column:user_uid;type:bytes;size:42;uniqueIndex:uix_social_link_user_provider,priority:1;not null" json:"-" yaml:"-"`
	Provider  string    `gorm:"type:bytes;size:16;uniqueIndex:uix_social_link_user_provider,priority:2;not null" json:"-" yaml:"-"`
	Binding   string    `gorm:"type:bytes;size:64;not null" json:"-" yaml:"-"`
	CreatedAt time.Time `json:"-" yaml:"-"`
}

// TableName returns the entity table name.
func (SocialLink) TableName() string {
	return "auth_social_links"
}

// validSocialIdentity accepts only the canonical digest of a supported identity.
func validSocialIdentity(provider, digest string) bool {
	switch provider {
	case "google", "microsoft", "github":
		return len(digest) == sha256.Size*2 && strings.Trim(digest, "0123456789abcdef") == ""
	default:
		return false
	}
}

// binding ties this specific link to the salted password hash. Replacing the
// password outside the normal account APIs also invalidates the link.
func (m SocialLink) binding(pw *Password) string {
	mac := hmac.New(sha256.New, []byte(pw.Hash))
	mac.Write([]byte("social-link-v1\x00" + m.UserUID + "\x00" + m.Provider + "\x00" + m.Digest))
	return hex.EncodeToString(mac.Sum(nil))
}

// socialCredential requires a live local account and a real bcrypt credential.
// During linking, lock both rows until insertion so a concurrent reset or
// deletion either wins first or also removes the just-created link.
func socialCredential(tx *gorm.DB, uid string, lock bool) (*Password, error) {
	var user User
	var pw Password
	if lock {
		tx = tx.Clauses(clause.Locking{Strength: "UPDATE"}).Session(&gorm.Session{})
	}
	if err := tx.Where("user_uid = ?", uid).Take(&user).Error; err != nil {
		return nil, err
	}
	if user.UserUID != uid || !user.CanLogIn() || !user.Provider().RequiresLocalPassword() {
		return nil, authn.ErrInvalidCredentials
	}
	if err := tx.Where("uid = ?", uid).Take(&pw).Error; err != nil {
		return nil, err
	}
	if _, err := pw.Cost(); err != nil || pw.UID != uid {
		return nil, authn.ErrInvalidCredentials
	}
	return &pw, nil
}

// CreateSocialLink requires the credential the caller just verified. Never
// upsert: neither a provider identity nor an account's link can be reassigned.
func CreateSocialLink(provider, digest, userUID string, verified *Password) error {
	if !validSocialIdentity(provider, digest) || rnd.InvalidUID(userUID, UserUID) || verified == nil || verified.UID != userUID {
		return authn.ErrInvalidCredentials
	}
	return Db().Transaction(func(tx *gorm.DB) error {
		current, err := socialCredential(tx, userUID, true)
		if err != nil {
			return err
		}
		if !hmac.Equal([]byte(verified.Hash), []byte(current.Hash)) {
			return authn.ErrInvalidCredentials
		}
		link := SocialLink{Provider: provider, Digest: digest, UserUID: userUID}
		link.Binding = link.binding(current)
		return tx.Create(&link).Error
	})
}

// FindSocialLink returns an empty UID only for a missing link. A disabled or
// stale link fails closed and cannot be claimed as a new identity.
func FindSocialLink(provider, digest string) (string, error) {
	if !validSocialIdentity(provider, digest) {
		return "", authn.ErrInvalidCredentials
	}
	var link SocialLink
	err := Db().Where("digest = ? AND provider = ?", digest, provider).Take(&link).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return "", nil
	} else if err != nil {
		return "", err
	}
	pw, err := socialCredential(Db(), link.UserUID, false)
	if err != nil {
		return "", err
	}
	if !hmac.Equal([]byte(link.Binding), []byte(link.binding(pw))) {
		return "", authn.ErrInvalidCredentials
	}
	return link.UserUID, nil
}

// DeleteSocialLinks removes every linked identity of the specified user.
func DeleteSocialLinks(userUID string) error {
	return deleteSocialLinks(Db(), userUID)
}

// deleteSocialLinks also runs inside credential and account deletion transactions.
func deleteSocialLinks(tx *gorm.DB, userUID string) error {
	if rnd.InvalidUID(userUID, UserUID) {
		return authn.ErrInvalidCredentials
	}
	return tx.Where("user_uid = ?", userUID).Delete(&SocialLink{}).Error
}
