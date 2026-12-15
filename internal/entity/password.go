package entity

import (
	"fmt"
	"strconv"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"

	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/clean"
	"github.com/photoprism/photoprism/pkg/rnd"
	"github.com/photoprism/photoprism/pkg/txt"
)

// PasswordCost is the bcrypt cost of new password hashes in production.
const PasswordCost = 12

// DefaultPasswordCost is the bcrypt cost new password hashes use, lowered to the minimum in test binaries.
var DefaultPasswordCost = PasswordCost

// init sets the bcrypt cost for binaries built by "go test", so tests that create accounts hash quickly.
func init() {
	DefaultPasswordCost = passwordCost(testing.Testing())
}

// passwordCost returns the bcrypt cost for new password hashes: the minimum in tests, PasswordCost otherwise.
func passwordCost(test bool) int {
	if test {
		return bcrypt.MinCost
	}

	return PasswordCost
}

// Password represents a password hash.
type Password struct {
	UID       string    `gorm:"type:bytes;size:255;primaryKey;" json:"UID"`
	Hash      string    `deepcopier:"skip" gorm:"type:bytes;size:255;" json:"Hash"`
	CreatedAt time.Time `deepcopier:"skip" json:"CreatedAt"`
	UpdatedAt time.Time `deepcopier:"skip" json:"UpdatedAt"`
}

// TableName returns the entity table name.
func (Password) TableName() string {
	return "passwords"
}

// NewPassword creates a new password instance.
func NewPassword(uid, pw string, allowHash bool) Password {
	if uid == "" {
		panic("auth: cannot set password without uid")
	}

	m := Password{UID: uid}

	if pw != "" {
		if err := m.SetPassword(pw, allowHash); err != nil {
			log.Errorf("auth: %s", err)
		}
	}

	return m
}

// SetPassword sets a new password stored as hash.
func (m *Password) SetPassword(pw string, allowHash bool) error {
	// Remove leading and trailing white space.
	pw = clean.Password(pw)

	// Check if password is too short or too long.
	if len([]rune(pw)) < 1 {
		return authn.ErrPasswordTooShort
	} else if len(pw) > txt.ClipPassword {
		return authn.ErrPasswordTooLong
	}

	// Check if string already is a bcrypt hash.
	if allowHash {
		if cost, err := bcrypt.Cost([]byte(pw)); err == nil && cost >= bcrypt.MinCost {
			m.Hash = pw
			return nil
		}
	}

	// Generate hash from plain text string using the default password cost.
	if bytes, err := bcrypt.GenerateFromPassword([]byte(pw), DefaultPasswordCost); err != nil {
		return err
	} else {
		m.Hash = string(bytes)
		return nil
	}
}

// Valid checks if the password is correct.
func (m *Password) Valid(s string) bool {
	return !m.Invalid(s)
}

// Invalid checks if the specified password is incorrect.
func (m *Password) Invalid(s string) bool {
	if m.Empty() || m.InvitationPending() {
		// Invalid, no password set.
		return true
	} else if s = clean.Password(s); s == "" {
		// Invalid, no password provided.
		return true
	} else if err := bcrypt.CompareHashAndPassword([]byte(m.Hash), []byte(s)); err != nil {
		// Invalid, does not match.
		return true
	}

	// Not invalid.
	return false
}

const invitationPrefix = "workspace-invite-v1:"

// MarkInvitation wraps a bcrypt code hash so it can never pass password login.
func (m *Password) MarkInvitation(expires time.Time) {
	m.Hash = invitationPrefix + strconv.FormatInt(expires.Unix(), 10) + ":" + m.Hash
}

// InvitationPending also includes expired codes so an owner can reissue them.
func (m *Password) InvitationPending() bool {
	return m != nil && strings.HasPrefix(m.Hash, invitationPrefix)
}

// VerifyInvitation checks a one-time code. The caller must consume the same
// hash with a conditional database update to prevent concurrent redemption.
func (m *Password) VerifyInvitation(code string, now time.Time) bool {
	if !m.InvitationValidAt(now) || code == "" || len(code) > 64 {
		return false
	}
	_, hash, _ := strings.Cut(strings.TrimPrefix(m.Hash, invitationPrefix), ":")
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(code)) == nil
}

// InvitationValidAt can be checked again after hashing the new password.
func (m *Password) InvitationValidAt(now time.Time) bool {
	if !m.InvitationPending() {
		return false
	}
	raw, hash, ok := strings.Cut(strings.TrimPrefix(m.Hash, invitationPrefix), ":")
	expiry, err := strconv.ParseInt(raw, 10, 64)
	return ok && hash != "" && err == nil && now.Unix() < expiry
}

// Create inserts a new row to the database.
func (m *Password) Create() error {
	return Db().Create(m).Error
}

// Save updates the record in the database or inserts a new record if it does not already exist.
func (m *Password) Save() error {
	if !rnd.IsUID(m.UID, UserUID) {
		return Db().Save(m).Error
	}
	return Db().Transaction(func(tx *gorm.DB) error {
		if err := tx.Save(m).Error; err != nil {
			return err
		}
		if err := deletePasskeys(tx, m.UID); err != nil {
			return err
		}
		return deleteSocialLinks(tx, m.UID)
	})
}

// Delete removes the password record from the database.
func (m *Password) Delete() error {
	if m.UID == "" {
		return fmt.Errorf("missing password uid")
	}

	if !rnd.IsUID(m.UID, UserUID) {
		return Db().Delete(m).Error
	}
	return Db().Transaction(func(tx *gorm.DB) error {
		if err := tx.Delete(m).Error; err != nil {
			return err
		}
		if err := deletePasskeys(tx, m.UID); err != nil {
			return err
		}
		return deleteSocialLinks(tx, m.UID)
	})
}

// FindPassword returns an entity pointer if exists.
func FindPassword(uid string) *Password {
	result := Password{}

	if err := Db().Where("uid = ?", uid).First(&result).Error; err == nil {
		return &result
	}

	return nil
}

// Cost returns the hashing cost of the currently set password.
func (m *Password) Cost() (int, error) {
	if m.Empty() {
		return 0, authn.ErrPasswordRequired
	}

	return bcrypt.Cost([]byte(m.Hash))
}

// Empty checks if a password has not been set yet.
func (m *Password) Empty() bool {
	return m.Hash == ""
}

// String returns the BCrypt Password Hash.
func (m *Password) String() string {
	if m == nil {
		return ""
	}

	return m.Hash
}
