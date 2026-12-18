package commands

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/pkg/authn"
	"github.com/photoprism/photoprism/pkg/rnd"
	"github.com/photoprism/photoprism/pkg/time/unix"
)

func TestPasswdCommand(t *testing.T) {
	t.Run("Description", func(t *testing.T) {
		assert.Contains(t, PasswdCommand.Description, UserPasswordDescription)
		assert.Contains(t, PasswdCommand.Description, "PHOTOPRISM_PASSWORD_LENGTH")
		assert.Contains(t, PasswdCommand.Description, "default 8 characters")
		assert.Contains(t, PasswdCommand.Description, "maximum is 72 bytes")
	})
	t.Run("UserNotFound", func(t *testing.T) {
		// Run command with test context.
		output, err := RunWithTestContext(PasswdCommand, []string{"passwd", "--show", "mila"})

		// Check command output for plausibility.
		assert.Error(t, err)
		assert.Empty(t, output)
	})
	t.Run("DeletedUser", func(t *testing.T) {
		// Run command with test context.
		output, err := RunWithTestContext(PasswdCommand, []string{"passwd", "--show", "uqxqg7i1kperxvu8"})

		// Check command output for plausibility.
		assert.Error(t, err)
		assert.Empty(t, output)
	})
	t.Run("DeletePassword", func(t *testing.T) {
		// Run command with test context.
		output, err := RunWithTestContext(PasswdCommand, []string{"passwd", "--rm", "no_local_auth"})

		// Check command output for plausibility.
		assert.NoError(t, err)
		assert.Empty(t, output)
	})
	t.Run("ChangePasswordRevokesSessions", func(t *testing.T) {
		// A new password ends the account's login sessions and keeps its app passwords.
		_, err := RunWithTestContext(UsersAddCommand, []string{"add", "--password=test1234", "--role=admin", "passwd-change"})
		require.NoError(t, err)

		deleteUserAfterTest(t, "passwd-change")
		m := entity.FindUserByName("passwd-change")
		require.NotNil(t, m)
		t.Cleanup(func() { m.RevokeSessions(nil, authn.RevokeAllSessions) })

		prevGetPassword := getPassword
		t.Cleanup(func() { getPassword = prevGetPassword })
		typed := "changed1234"
		getPassword = func() string { return typed }

		login := entity.NewSession(unix.Day, 0).SetUser(m)
		require.NoError(t, login.Create())
		app, err := entity.AddClientSession("Passwd Change Test", unix.Day, "*", authn.GrantPassword, m)
		require.NoError(t, err)
		token := entity.NewSession(unix.Day, 0).SetUser(m)
		token.SetProvider(authn.ProviderClient)
		token.SetMethod(authn.MethodOAuth2)
		require.NoError(t, token.Create())
		grant := &entity.Grant{UserUID: m.UserUID, ClientID: "https://app.example.com/", RefreshHash: rnd.Base36(32)}
		require.NoError(t, grant.Create())
		t.Cleanup(func() { entity.DeleteUserGrants(m.UserUID) })

		_, err = RunWithTestContext(PasswdCommand, []string{"passwd", "--show", "passwd-change"})
		require.ErrorContains(t, err, "--hash-file")
		path := newCredentialPath(t)
		messages := captureResetLog(t)
		out, err := RunWithTestContext(PasswdCommand, []string{"passwd", "--hash-file", path, "passwd-change"})
		require.NoError(t, err)
		assert.Contains(t, out, "New password: ")
		assert.Contains(t, out, "Retype Password: ")
		hash := strings.TrimSpace(readPrivateOutput(t, path))
		assert.Equal(t, entity.FindPassword(m.UserUID).Hash, hash)
		for _, value := range []string{typed, hash} {
			assert.NotContains(t, out, value)
			assert.NotContains(t, messages.String(), value)
		}
		assert.False(t, entity.FindPassword(m.UserUID).Invalid("changed1234"))

		// Login sessions and connected apps end; app passwords and client access tokens stay valid.
		_, err = entity.FindSession(login.ID)
		assert.Error(t, err)
		assert.Nil(t, entity.FindGrant(grant.GrantUID))
		_, err = entity.FindSession(app.ID)
		assert.NoError(t, err)
		_, err = entity.FindSession(token.ID)
		assert.NoError(t, err)
	})
	t.Run("LengthPolicy", func(t *testing.T) {
		prevGetPassword := getPassword
		t.Cleanup(func() { getPassword = prevGetPassword })
		for _, tc := range []struct{ typed, reason string }{
			{strings.Repeat("界", 10), "at least 12 characters"},
			{strings.Repeat("界", 25), "at most 72 bytes"},
		} {
			var out strings.Builder
			getPassword = func() string { return tc.typed }
			password, err := promptNewPassword(&out, 12)
			require.ErrorContains(t, err, tc.reason)
			assert.Empty(t, password)
			assert.NotContains(t, err.Error(), tc.typed)
			assert.Equal(t, "New password: ", out.String())
		}
	})
	t.Run("PasswordsDoNotMatch", func(t *testing.T) {
		prevGetPassword := getPassword
		t.Cleanup(func() { getPassword = prevGetPassword })
		typed := []string{"changed1234", "changed5678"}
		getPassword = func() string {
			next := typed[0]
			typed = typed[1:]
			return next
		}

		_, err := RunWithTestContext(PasswdCommand, []string{"passwd", "alice"})
		assert.Error(t, err)
		assert.False(t, entity.FindPassword(entity.UserFixtures.Get("alice").UserUID).Valid("changed1234"))
	})
	t.Run("DeletePasswordRevokesSessions", func(t *testing.T) {
		// Removing the password ends the account's login sessions and keeps its app passwords.
		_, err := RunWithTestContext(UsersAddCommand, []string{"add", "--password=test1234", "--role=admin", "passwd-revoke"})
		require.NoError(t, err)

		deleteUserAfterTest(t, "passwd-revoke")
		m := entity.FindUserByName("passwd-revoke")
		require.NotNil(t, m)
		t.Cleanup(func() { m.RevokeSessions(nil, authn.RevokeAllSessions) })

		login := entity.NewSession(unix.Day, 0).SetUser(m)
		require.NoError(t, login.Create())
		app, err := entity.AddClientSession("Passwd Revoke Test", unix.Day, "*", authn.GrantPassword, m)
		require.NoError(t, err)

		_, err = RunWithTestContext(PasswdCommand, []string{"passwd", "--rm", "passwd-revoke"})
		require.NoError(t, err)
		assert.Nil(t, entity.FindPassword(m.UserUID))

		_, err = entity.FindSession(login.ID)
		assert.Error(t, err)
		_, err = entity.FindSession(app.ID)
		assert.NoError(t, err)
	})
}
