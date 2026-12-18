package entity

import (
	"crypto/sha256"
	"encoding/json"
	"testing"

	"github.com/go-webauthn/webauthn/webauthn"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/pkg/rnd"
)

// TestPasskeyStore exercises encrypted persistence, isolation, counter races and revocation.
func TestPasskeyStore(t *testing.T) {
	u, pw := socialLinkUser(t, "passkey-first")
	other, otherpw := socialLinkUser(t, "passkey-second")
	require.Equal(t, "auth_passkeys", Passkey{}.TableName())
	_, err := NewPasskeyStore(nil)
	require.Error(t, err)
	secret := sha256.Sum256([]byte("isolated-test-instance"))
	store, err := NewPasskeyStore(secret[:])
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, deletePasskeys(Db(), u.UserUID)) })
	c := &webauthn.Credential{ID: []byte("credential-one"), PublicKey: []byte("public-test-key")}
	proof := store.RegistrationProof(pw)
	otherSecret := sha256.Sum256([]byte("second-test-instance"))
	otherStore, err := NewPasskeyStore(otherSecret[:])
	require.NoError(t, err)
	require.NotEqual(t, proof, otherStore.RegistrationProof(pw))
	require.NotEqual(t, proof, store.RegistrationProof(&Password{UID: other.UserUID, Hash: pw.Hash}))
	require.NotEqual(t, proof, store.RegistrationProof(&Password{UID: pw.UID, Hash: "changed"}))
	_, err = store.Create(u.UserUID, "Work", proof, c)
	require.Error(t, err, "requires user verification")
	c.Flags.UserVerified = true
	_, err = store.Create(u.UserUID, "Work", [32]byte{}, c)
	require.Error(t, err, "stale password")
	key, err := store.Create(u.UserUID, " Work ", proof, c)
	require.NoError(t, err)
	require.True(t, store.Enrolled())
	require.Equal(t, rnd.Sha256(c.ID), key.ID)
	require.NotContains(t, string(key.Credential), "public-test-key")
	require.Equal(t, "Work", key.Name)
	raw, err := json.Marshal(key)
	require.NoError(t, err)
	require.NotContains(t, string(raw), "Credential")
	require.NotContains(t, string(raw), key.Revision)
	require.NotContains(t, string(raw), key.UserUID)
	_, err = store.Create(other.UserUID, "Another", store.RegistrationProof(otherpw), c)
	require.Error(t, err, "duplicate credential")
	require.Error(t, store.Delete(other.UserUID, key.ID))
	rows, credentials, err := store.List(u.UserUID, false)
	require.NoError(t, err)
	require.Len(t, rows, 1)
	require.Empty(t, rows[0].Credential)
	require.Empty(t, credentials)
	_, credentials, err = store.List(u.UserUID, true)
	require.NoError(t, err)
	require.Len(t, credentials, 1)
	require.Equal(t, c.ID, credentials[0].ID)
	reopened, err := NewPasskeyStore(secret[:])
	require.NoError(t, err)
	prior, cred, err := reopened.Find(key.ID)
	require.NoError(t, err)
	require.Equal(t, c.PublicKey, cred.PublicKey)
	cred.Authenticator.SignCount = 1
	rev, err := store.Advance(*prior, cred)
	require.NoError(t, err)
	require.NotEqual(t, prior.Revision, rev)
	_, err = store.Advance(*prior, cred)
	require.Error(t, err, "stale counter")
	current, updated, err := store.Find(key.ID)
	require.NoError(t, err)
	require.NotNil(t, current.LastUsedAt)
	require.Equal(t, uint32(1), updated.Authenticator.SignCount)
	updated.Authenticator.CloneWarning = true
	_, err = store.Advance(*current, updated)
	require.Error(t, err)
	secret[0] ^= 1
	foreign, err := NewPasskeyStore(secret[:])
	require.NoError(t, err)
	_, _, err = foreign.Find(key.ID)
	require.Error(t, err, "different installation key")
	require.NoError(t, store.Delete(u.UserUID, key.ID))
	_, _, err = store.Find(key.ID)
	require.Error(t, err)
	_, err = store.Create(u.UserUID, "Phone", proof, c)
	require.NoError(t, err)
	require.NoError(t, u.SetPassword("ChangePassword123!"))
	rows, _, err = store.List(u.UserUID, false)
	require.NoError(t, err)
	require.Empty(t, rows)
	_, _, err = store.Find(key.ID)
	require.Error(t, err)
}
