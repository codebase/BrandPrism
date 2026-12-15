# Sign-in and member access

Use a current source build and a private library. The published v0.1.0-preview.2 image predates these features. Keep a working password for a local administrator while you set up sign-in.

## Set up a provider in Administration

1. Sign in as the library administrator. Open **Administration → Sign-In Methods** and choose Google, Microsoft or GitHub.
2. Open the linked provider console. Register a web application and copy the address shown in BrandPrism into its redirect or callback field. GitHub also asks for a homepage. You register each application once per installation.
3. Enter the client ID and secret in BrandPrism. For Microsoft, also enter the directory ID. Choose **Save & Test** and complete the provider prompt. Testing leaves sign-in off and does not link your account.
4. When BrandPrism reports a successful test, choose **Enable**. Changes apply immediately. Use **Disable** before replacing credentials. Removing saved credentials does not revoke the secret in the provider console.
5. Open **Settings → Account → Sign-In Methods**. Choose **Connect**, verify the external account, then confirm with your BrandPrism password and any required second factor. Test sign-in in a separate browser before closing your administrator session.

BrandPrism encrypts credentials saved through the wizard in `keys/sign-in/providers.enc` under the configuration directory. Protect this directory and its key file `provider.key` together. Anyone with both files can decrypt the credentials. Keep a separate, access-controlled backup or plan to register fresh credentials after restoring a library. Do not share the key or store it in source control. Server-managed credentials take precedence and are read-only in the wizard.

## Invite a member

Open **Administration → Members → Invite Member**. Choose a username and an available role. Share the activation address, username and one-time code privately. BrandPrism does not email the code. It expires in 24 hours. Use **New Code** to replace a missing code. The member sets a password and signs in before connecting a provider. A new Google, Microsoft or GitHub identity cannot create an account or grant itself access.

**Administration → Activity Log** shows up to 100 recent access events in memory. Restarting the server clears this list. Use a separate audit system if you need durable records.

## Add a passkey

Open **Settings → Account → Passkeys** in a browser that supports WebAuthn. Choose **Add passkey**, name the device, confirm your account and follow the browser prompt. Use your permanent HTTPS hostname or `http://localhost`. IP addresses such as `127.0.0.1` cannot be used as the relying party ID. The login button appears after enrollment. Two-factor checks still apply when configured.

To use localhost with the native development launcher, set `BRANDPRISM_LOCAL_HOST=localhost` for setup, start and status. For example, after the [native build](setup.md#native-development), run

```sh
BRANDPRISM_LOCAL_HOST=localhost node scripts/brandprism-local.mjs start
```

For a source Compose install, add the following override to your Compose configuration. Match the port to the one you publish and keep the listener bound to loopback.

```yaml
services:
  app:
    environment:
      PHOTOPRISM_SITE_URL: "http://localhost:2342/"
```

Use the localhost URL in your browser. The server still listens only on the loopback interface. Switching from an IP address to localhost starts a separate browser session. Keep the same hostname for future sign-ins.

Use **Disconnect** to unlink a provider or **Remove** to revoke a passkey. Removing a passkey from BrandPrism leaves the device's copy in place. Changing the local password removes all linked providers and passkeys for that user. Revoke active sessions separately.

## Provider registration details

Use the address that the browser actually visits. For a local server configured with `PHOTOPRISM_SITE_URL=http://localhost:24671/` the exact callbacks are

| Provider | Browser redirect URI |
| --- | --- |
| Google | `http://localhost:24671/api/v1/auth/google/callback` |
| Microsoft | `http://localhost:24671/api/v1/auth/microsoft/callback` |
| GitHub | `http://localhost:24671/api/v1/auth/github/callback` |

Replace the base URL for your installation, including any subdirectory **before** `/api/v1`. The native development launcher and source Compose file default to `http://127.0.0.1:2342/`. Match the host, port and path exactly. The UI path `/library` is absent from the callbacks. Use HTTPS outside loopback and preserve the original Host at the reverse proxy. Use separate registrations for development and production.

- **Google** — Create a [web application OAuth client](https://developers.google.com/identity/openid-connect/openid-connect), configure the audience and test users, and add the authorized redirect URI. The app requests `openid profile`.
- **Microsoft** — [Register an Entra application](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app) for one directory, choose the **Web** platform, add the [redirect URI](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url) and create a client secret. Save its **value**, the application ID and directory ID. Use the tenant GUID. Consumer accounts and the `common` endpoint are unsupported. The app requests `openid`.
- **GitHub** — [Create an OAuth App](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app) with the library homepage and the authorization callback URL. Generate a client secret. Sign-in uses the numeric account ID and requests no additional permissions.

## Optional server-managed configuration

Set only the providers you use. Mount secret values as separate read-only files outside the repository, asset tree, backups and application data volume. Each path must be absolute and readable by the server process. The file contains the secret value alone. Never put client secrets in frontend code, screenshots, Git, shell history or support requests.

| Provider | Client ID variable | Secret path variable |
| --- | --- | --- |
| Google | `BRANDPRISM_GOOGLE_CLIENT_ID` | `BRANDPRISM_GOOGLE_CLIENT_SECRET_FILE` |
| Microsoft | `BRANDPRISM_MICROSOFT_CLIENT_ID` | `BRANDPRISM_MICROSOFT_CLIENT_SECRET_FILE` |
| GitHub | `BRANDPRISM_GITHUB_CLIENT_ID` | `BRANDPRISM_GITHUB_CLIENT_SECRET_FILE` |

Microsoft also requires `BRANDPRISM_MICROSOFT_TENANT_ID`. The server can alternatively read a secret injected by a secret manager into the corresponding `_CLIENT_SECRET` environment variable. Supplying both forms disables that provider. The native launcher accepts only the file form and passes through the listed variables.

For a [native development build](setup.md#native-development), set the public IDs and file paths in the terminal that launches the app. For example, after saving the Google secret privately, use

```sh
export BRANDPRISM_GOOGLE_CLIENT_ID="replace-with-the-web-client-id"
export BRANDPRISM_GOOGLE_CLIENT_SECRET_FILE="$HOME/.config/brandprism/google.secret"
node scripts/brandprism-local.mjs setup
node scripts/brandprism-local.mjs start
```

For a source Compose deployment, an optional override can mount the secret. Save the following as a file outside the checkout. Set `BRANDPRISM_GOOGLE_CLIENT_ID` and `BRANDPRISM_GOOGLE_CLIENT_SECRET_FILE` on the host. The latter points to the private host file. Ensure the unprivileged container user (UID 10001) can read the mount without making the source file publicly readable.

```yaml
services:
  app:
    environment:
      BRANDPRISM_GOOGLE_CLIENT_ID: "${BRANDPRISM_GOOGLE_CLIENT_ID:?required}"
      BRANDPRISM_GOOGLE_CLIENT_SECRET_FILE: /run/secrets/brandprism_google
    secrets:
      - brandprism_google
secrets:
  brandprism_google:
    file: "${BRANDPRISM_GOOGLE_CLIENT_SECRET_FILE:?required}"
```

```sh
docker compose -f compose.brandprism.yaml -f "$HOME/.config/brandprism/sign-in.yaml" up -d --build
```

Repeat the environment and secret entries with distinct names for other providers. Keep the same Compose project and volume on subsequent restarts. Launchers that pin a prebuilt release cannot enable a newer feature through configuration alone.

## Verify sign-in

1. Restart the app after changing environment variables or mounted secrets. Open `/api/v1/auth/providers` on the configured base URL. It returns only the enabled names. This checks local configuration. It cannot verify client credentials with the provider.
2. In a private browser window, choose a provider and confirm which external account you are using. On the first visit choose **Connect and Sign In** after entering your existing BrandPrism username, password and verification code if enabled. Never connect someone else's account on a shared browser.
3. Sign out and retry in a new window. An existing link skips the password, still requires local two-factor verification when enabled, and keeps the same library permissions. Check that a different identity cannot use that link.
4. Test the password fallback. To revoke all provider links for one account, change its local password and revoke existing sessions. Disabling a provider in Administration stops new sign-ins immediately. It does not revoke active sessions. Rotate compromised secrets at the provider as well.

## Security and troubleshooting

- The server checks a browser-bound, single-use state, PKCE, and the verified issuer and subject. Google and Microsoft also require a signed ID token with the correct audience and nonce. The server saves a digest of the stable identity. Email addresses do not decide ownership. Provider tokens stay out of the user's BrandPrism session.
- Each step expires after five minutes. A canceled attempt, changed password, invalid code, expired state or server restart may require starting over. Use one tab per provider. In-flight state is process-local. Use one replica per workspace or session affinity across the login, callback and completion requests.
- A missing button usually means the host differs from the configured URL, the mounted secret is unreadable, or a field is missing. Public demos and Portal mode do not offer these buttons. Do not loosen the host or origin checks to work around a proxy configuration error.
- Exclude sign-in paths from caching, access logs containing query strings, request-body capture and session recording. Require outbound HTTPS to the selected providers. Limit the identity provider audience and retain a tested recovery account.
- Before rollout, exercise each real provider in its own staging registration. Check sign-out, rejected accounts, two-factor recovery, backup restore and access revocation. The automated tests use simulated provider responses.

[OAuth security best current practice](https://www.rfc-editor.org/rfc/rfc9700.html) describes the authorization-code and browser-binding protections used here.
