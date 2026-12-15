package entity

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/rnd"
)

func socialLinkUser(t *testing.T, name string) (*User, *Password) {
	t.Helper()
	u := newPreviewTestUser(t, name)
	require.NoError(t, u.SetPassword("NewPassword123!"))
	pw := FindPassword(u.UserUID)
	require.NotNil(t, pw)
	t.Cleanup(func() {
		require.NoError(t, DeleteSocialLinks(u.UserUID))
		require.NoError(t, Db().Delete(&Password{}, "uid = ?", u.UserUID).Error)
	})
	return u, pw
}

func TestSocialLinkIdentity(t *testing.T) {
	u, pw := socialLinkUser(t, "social-first")
	v, other := socialLinkUser(t, "social-second")
	first, second := rnd.Sha256([]byte("first")), rnd.Sha256([]byte("second"))
	require.Equal(t, "auth_social_links", SocialLink{}.TableName())
	require.NoError(t, CreateSocialLink("github", first, u.UserUID, pw))
	require.Error(t, CreateSocialLink("github", first, u.UserUID, pw))
	require.Error(t, CreateSocialLink("github", first, v.UserUID, other))
	require.Error(t, CreateSocialLink("google", first, v.UserUID, other))
	require.Error(t, CreateSocialLink("github", second, u.UserUID, pw))
	require.NoError(t, CreateSocialLink("google", second, u.UserUID, pw))
	require.NoError(t, CreateSocialLink("microsoft", rnd.Sha256([]byte("third")), v.UserUID, other))
	require.NoError(t, DeleteSocialLinks(v.UserUID))
	require.Error(t, DeleteSocialLinks(""))

	uid, err := FindSocialLink("github", first)
	require.NoError(t, err)
	require.Equal(t, u.UserUID, uid)
	uid, err = FindSocialLink("google", first)
	require.NoError(t, err)
	require.Empty(t, uid)
	uid, err = FindSocialLink("google", second)
	require.NoError(t, err)
	require.Equal(t, u.UserUID, uid)

	require.NoError(t, DeleteSocialLinks(u.UserUID))
	for provider, digest := range map[string]string{"github": first, "google": second} {
		uid, err = FindSocialLink(provider, digest)
		require.NoError(t, err)
		require.Empty(t, uid)
	}
}

func TestSocialLinkRejectsInvalidInput(t *testing.T) {
	u, pw := socialLinkUser(t, "social-invalid")
	digest := rnd.Sha256([]byte("social"))
	for _, test := range []struct{ provider, digest string }{
		{"", digest}, {"local", digest}, {"GOOGLE", digest}, {"google", ""},
		{"google", "a@example.org"}, {"github", strings.ToUpper(digest)}, {"github", strings.Repeat("-", 64)},
	} {
		require.Error(t, CreateSocialLink(test.provider, test.digest, u.UserUID, pw))
		uid, err := FindSocialLink(test.provider, test.digest)
		require.Error(t, err)
		require.Empty(t, uid)
	}
	require.Error(t, CreateSocialLink("github", digest, u.UserUID, nil))
	require.Error(t, CreateSocialLink("github", digest, rnd.GenerateUID(UserUID), pw))
	require.Error(t, CreateSocialLink("github", digest, u.UserUID, &Password{UID: u.UserUID}))
	require.NoError(t, Db().Model(pw).UpdateColumn("hash", "pending").Error)
	pw.Hash = "pending"
	require.Error(t, CreateSocialLink("github", digest, u.UserUID, pw))
}

func TestSocialLinkRevocation(t *testing.T) {
	u, pw := socialLinkUser(t, "social-revoke")
	digest := rnd.Sha256([]byte("revocation"))
	expectMissing := func() {
		t.Helper()
		uid, err := FindSocialLink("google", digest)
		require.NoError(t, err)
		require.Empty(t, uid)
	}
	require.NoError(t, CreateSocialLink("google", digest, u.UserUID, pw))
	require.NoError(t, u.SetPassword("NewPassword123!")) // Even the same password has a new salt.
	expectMissing()
	require.Error(t, CreateSocialLink("google", digest, u.UserUID, pw))
	require.NoError(t, CreateSocialLink("google", digest, u.UserUID, FindPassword(u.UserUID)))
	require.NoError(t, u.DeletePassword())
	expectMissing()
	require.Error(t, CreateSocialLink("google", digest, u.UserUID, pw))
	require.NoError(t, u.SetPassword("NewPassword123!"))
	pw = FindPassword(u.UserUID)
	require.NoError(t, CreateSocialLink("google", digest, u.UserUID, pw))
	require.NoError(t, u.Delete())
	expectMissing()
	require.Error(t, CreateSocialLink("google", digest, u.UserUID, pw))
}

func TestSocialLinkChecksCurrentAccess(t *testing.T) {
	u, pw := socialLinkUser(t, "social-disabled")
	digest := rnd.Sha256([]byte("disabled"))
	require.NoError(t, CreateSocialLink("github", digest, u.UserUID, pw))
	expectDenied := func() {
		t.Helper()
		uid, err := FindSocialLink("github", digest)
		require.Error(t, err)
		require.Empty(t, uid)
		require.Error(t, CreateSocialLink("google", rnd.Sha256([]byte("rejected")), u.UserUID, pw))
	}
	u.CanLogin = false
	require.NoError(t, u.Save())
	expectDenied()
	u.CanLogin = true
	u.AuthProvider = authn.ProviderOIDC.String()
	require.NoError(t, u.Save())
	expectDenied()
	u.AuthProvider = authn.ProviderLocal.String()
	require.NoError(t, u.Save())
	uid, err := FindSocialLink("github", digest)
	require.NoError(t, err)
	require.Equal(t, u.UserUID, uid)

	// A partial restore or direct password update bypasses the normal deletion path.
	replacement := NewPassword(u.UserUID, "ChangedPassword123!", false)
	require.NoError(t, Db().Model(&Password{}).Where("uid = ?", u.UserUID).UpdateColumn("hash", replacement.Hash).Error)
	expectDenied()
}
