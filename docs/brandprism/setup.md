# Run a Private BrandPrism Library

This developer preview starts with an empty SQLite library at [127.0.0.1:2342](http://127.0.0.1:2342/). The [public demo](https://brandprism.app/library/browse?view=cards) uses a separate read-only sample library. Use sample files and a single trusted team. These launchers use HTTP on loopback. Keep the app off the public internet.

Choose the [prebuilt release](#docker-compose) for a new library, [build from source](#build-from-source) to work on the code or [connect an agent](#connect-an-agent) to an existing installation.

## Docker Compose

Start Docker with Compose v2 or newer on macOS, Windows or Linux. On Windows select Linux containers in Docker Desktop. Use a local Docker engine. The prebuilt release works without Git, Node.js, Python or a registry account.

### Quick install

Review the [shell installer](https://brandprism.app/install.sh) or [PowerShell installer](https://brandprism.app/install.ps1) before using the corresponding shortcut. The installer detects your Docker engine's architecture, verifies the Compose file and image archive, loads the image into Docker and runs the app from `~/BrandPrism/compose.yaml`. If that directory is already a checkout, use the source instructions or choose a separate directory for the manual install.

**macOS or Linux**

```sh
curl -fsSL https://brandprism.app/install.sh | sh
```

**Windows PowerShell**

```powershell
irm https://brandprism.app/install.ps1 | iex
```

### Manual install

1. Check the Docker engine with `docker version --format '{{.Server.Os}}/{{.Server.Arch}}'`. From [v0.1.0-preview.1](https://github.com/codebase/BrandPrism/releases/tag/v0.1.0-preview.1) download `compose.yaml`, `SHA256SUMS` and the matching image into a new private folder. Choose `brandprism-linux-amd64.tar.gz` for `linux/amd64` or `brandprism-linux-arm64.tar.gz` for `linux/arm64`.
2. Compare the SHA-256 of both `compose.yaml` and the downloaded archive with their entries in `SHA256SUMS`. Use `shasum -a 256 FILE` on macOS, `sha256sum FILE` on Linux or `Get-FileHash FILE -Algorithm SHA256` in PowerShell, replacing `FILE` with each filename. Stop on any mismatch.
3. Inspect the Compose file. Check for a `brandprism-local` image with a 64-character tag derived from the multi-platform image digest, `pull_policy: never`, a loopback port, a named volume and password authentication. If Docker already has a `brandprism-local` project or `brandprism-local_library` volume, locate the existing installation before continuing.
4. From that folder, run `docker load -i brandprism-linux-amd64.tar.gz` for x86-64 or `docker load -i brandprism-linux-arm64.tar.gz` for ARM64. Confirm the loaded tag matches the Compose file. Then validate and start the library.

```sh
docker compose -p brandprism-local -f compose.yaml config --quiet
docker compose -p brandprism-local -f compose.yaml up --no-build -d --wait
docker compose -p brandprism-local -f compose.yaml ps
```

### First sign-in and shutdown

Open [the local library](http://127.0.0.1:2342/) and sign in as **admin**. For a quick install, open a private terminal and run `cd ~/BrandPrism`. For a manual install, use the folder that contains the release Compose file. Only the owner should run the next command. Keep its output out of screenshots, chat and support logs.

```sh
docker compose -p brandprism-local -f compose.yaml exec -T app cat /data/admin-password
```

Change the password after signing in. The file contains only the initial password. Editing it does not reset the account. Keep the file with the volume, as the launcher refuses to initialize a second password for existing data.

Stop with `docker compose -p brandprism-local -f compose.yaml down`. The named volume retains the originals, database, configuration and bootstrap credential. Never add `-v` when keeping your library. Reuse the same file and project name to start again. Before changing releases, stop the server and take a complete backup of the volume.

## Build from Source

Install Git and Docker with Compose v2 or newer. The first build downloads the base images and locked dependencies and includes FFmpeg and ExifTool for video and metadata. The source project uses its own volume and the same default port as the release. If a checkout already exists, start from its root and skip the first two commands.

```sh
git clone https://github.com/codebase/BrandPrism.git
cd BrandPrism
docker compose -f compose.brandprism.yaml config --quiet
docker compose -f compose.brandprism.yaml up --build -d --wait
docker compose -f compose.brandprism.yaml ps
```

Specify `-f compose.brandprism.yaml` each time. Plain `docker compose up` selects the inherited development stack, which has test credentials and additional services.

The owner can read the initial **admin** password from a private terminal in the checkout. Change it after signing in.

```sh
docker compose -f compose.brandprism.yaml exec -T app cat /data/admin-password
```

Stop the server with `docker compose -f compose.brandprism.yaml down`. Keep the named volume. Re-run the build command after updating the checkout.

If the port is in use, set `BRANDPRISM_PORT` before starting the app. In PowerShell use `$env:BRANDPRISM_PORT = "24500"`. On macOS or Linux use `export BRANDPRISM_PORT=24500`. Visit [127.0.0.1:24500](http://127.0.0.1:24500/) in this example.

### Verify installer files

To reproduce the installer files from source, use Node.js 24.15+ and Info-ZIP (`zip` and `unzip`) on macOS or Linux. The installer tests use a local Docker fixture. Install PowerShell 7 (`pwsh`) to exercise the Windows installer as well.

```sh
node --test scripts/installation.test.mjs scripts/test/brandprism-install.test.mjs scripts/test/brandprism-local.test.mjs
mkdir -p build/brandprism-install
node --input-type=module -e 'import { installationFiles } from "./scripts/installation.mjs"; installationFiles("build/brandprism-install")'
```

Compare `build/brandprism-install/SHA256SUMS` with the file attached to the [GitHub release](https://github.com/codebase/BrandPrism/releases) named in [release.json](../../docker/brandprism/release.json). The package includes the Compose file, both installers, agent instructions and a portable skill. The checksums for the two Linux image archives come from the release manifest. Download and verify those archives separately for a [manual install](#manual-install).

## Native Development

On macOS or Linux, install Node.js 24.15+ LTS or 26+, npm 9+, Go 1.27 or a Go installation with automatic toolchain downloads, a C compiler, pkg-config, libvips and the TensorFlow C development library. Install FFmpeg and ExifTool for video indexing and metadata. On macOS with Xcode Command Line Tools and Homebrew, use `brew install go pkg-config vips libtensorflow ffmpeg exiftool` for the native dependencies. The launcher recognizes Intel and Apple Silicon Homebrew prefixes. For Windows use Compose or a Linux filesystem in WSL.

```sh
node scripts/brandprism-local.mjs doctor
node scripts/brandprism-local.mjs start
```

The first start installs missing dependencies, builds the client and server if needed and runs the app in the foreground. The private directory `.local/brandprism/` holds the SQLite library, originals and the initial `admin-password` file. Read that file privately to sign in as **admin**. Stop the server with Ctrl+C. After a source change, run `node scripts/brandprism-local.mjs setup` to rebuild without starting. If the lockfile changed, run `npm ci --ignore-scripts --no-audit --no-fund` before rebuilding.

All local launchers use password authentication, session-bound previews and a separate private data directory. WebDAV and optional AI classification are disabled. If the launcher reports an ownership problem or configuration override, review the indicated file and back up existing data before changing anything.

## Agent Checks

Give your agent the [discovery guide](https://brandprism.app/llms.txt) or [skill](../../skills/brandprism/SKILL.md). The [skill ZIP](https://brandprism.app/brandprism-skill.zip) is available for clients that support skill imports. Review its instructions before installing it. Installation alone grants no access to the library.

Agents can run the Compose commands without reading credentials. Wait for a healthy container, then report the URL and how the owner can retrieve the initial password. Never print the password, session cookie or access token in a report.

From a checkout with Node.js available, use `node scripts/brandprism-local.mjs status` for any running installation. Use the same port as the server. The command checks the operational status, password mode and denied anonymous access to both the photo and DAM asset APIs. It exits nonzero if any check fails. A normal response looks like this.

```json
{"ok":true,"url":"http://127.0.0.1:2342/","reachable":true,"operational":true,"private":true,"anonymousPhotosStatus":401,"anonymousAssetsStatus":401}
```

The native `doctor` command also returns JSON. Check `checks` for required tools and `media` for optional FFmpeg and ExifTool versions. Run `node --test scripts/test/brandprism-local.test.mjs` to exercise isolation, credential permissions and the health checks without starting the application.

## Connect an Agent

The local MCP server supports Streamable HTTP and OAuth authorization code with PKCE (S256). Use a client on the same machine that supports a pre-registered client ID. A cloud-only client cannot reach your loopback address. The public demo has no MCP endpoint.

1. Decide what the agent may read. Use `mcp brands` for names and colors, `mcp assets` for unexpired approved or published asset metadata and revision history, or `mcp brands assets` to follow a designated logo to its asset record. These grants apply to the whole catalog. They exclude file downloads and changes to the library.
2. Get the callback URI from the MCP client's OAuth settings. Check its origin and path. An owner can register a new client from the release install directory with the command below. Replace `CLIENT_CALLBACK_URI` with the client's actual callback and choose the minimum scopes. For a source build, replace `-p brandprism-local -f compose.yaml` with `-f compose.brandprism.yaml`.

```sh
docker compose -p brandprism-local -f compose.yaml exec -T app /opt/brandprism/bin/photoprism clients add --name "Local library agent" --redirect-uri "CLIENT_CALLBACK_URI" --scope "mcp brands"
```

3. Enter the returned client ID, the same scopes and `http://127.0.0.1:2342/api/v1/mcp` in the client. No client secret is required. Use the library's actual port if different. OAuth discovery is available on that server at `/.well-known/oauth-protected-resource/api/v1/mcp` and `/.well-known/oauth-authorization-server`.
4. Start the OAuth connection. The owner signs in through the browser as an unrestricted administrator with MCP enabled. Check the app identity and requested permissions before approving. Keep passwords and tokens out of the agent conversation.
5. Check `tools/list` and try `list_brands` with brand access or `search_assets` with asset access. A new library can return an empty list. If a scope is missing, review the registered scopes and reauthorize only with the owner's consent. Revoke access under **Settings → Account → Connected Apps**.

The [five DAM tools](../../internal/mcp/README.md#brandprism-access) read saved brand and managed asset records. A brand filter cannot isolate one team's data from another. An approval applies to the current revision and does not establish licensing rights.

## Versions and Storage

In the signed-in app choose **All Assets → Managed Files**. Upload documents, logos and videos here. To start from an indexed photo, open its information button and choose **Manage Versions → Add to Managed Files**. This takes a snapshot. Changes to the managed file leave the indexed original alone and later edits to the original do not sync automatically. If an indexed photo is missing, check **Review** and the **Quality Filter** under **Settings → Content**.

**Version History** is on by default under **Settings → Content → Managed Files**. An unrestricted super administrator can change it for this installation. With history enabled, uploading a replacement preserves the previous file. Restoring a saved version makes it the current draft and reuses the stored bytes. Versions have sequential numbers and an activity log.

When history is off, an upload or restore requires confirmation before it replaces the current file. A replaced file can become unrecoverable. Existing historical versions stay intact and numbers continue increasing. Turning history back on preserves future revisions. The launchers do not set an automatic retention period.

The storage display adds up distinct stored files in the managed library. The retained total includes earlier versions and archived files. A file shared by a restored and a historical version counts once as current. Separate uploads of identical content can consume space separately. The display omits originals outside this library, thumbnails, backups, database files and filesystem overhead. It does not charge anyone.

To back up the app, stop it and copy the entire private volume or native data directory, including the database, configuration, originals and `storage/managed-assets`. Keep the copy private. An export of the indexed media alone will miss managed versions. Verify recovery on a separate installation before relying on a backup.

## Review and Sharing

Edit details before submitting the draft under **Review**. A reviewer can approve or reject it with a note. Select current approved files to download a custom ZIP of up to 100 MiB. In the managed panel, JPEG, PNG, WebP, GIF, MP4 and WebM have inline previews for supported formats up to 32 MiB. Video playback also depends on browser codec support.

Authorized managers can issue links for 1, 7 or 30 days. Anyone with the link can download the approved version until the earlier of the link deadline or rights expiry. Usage dates are valid through the end of the selected UTC day. The URL appears once. Revocation, a new draft, replacement, restoration or archiving invalidates the link. A recipient may keep copies they have already downloaded.

Use a single trusted team for this preview. Managed file permissions depend on role, ownership and review state. Brand and campaign filters do not isolate workspaces. Expiring links created on loopback only work from that host. Before testing on a shared network, configure a secure origin and exclude the entire `/public/asset-links/` path from access logs, analytics and request traces.

## Download an Encrypted Backup

1. Pause edits and uploads. The export reads live files and needs temporary server space for the full archive.
2. Sign in as an unrestricted super admin over HTTPS or loopback. Open **Settings → Backup** with backups and downloads enabled.
3. Confirm a unique 12–128 character password and store it separately. BrandPrism cannot recover it.
4. Choose **Download Backup** and keep the page open. Use desktop Chrome or Edge above 256 MiB. That limit applies to browsers without direct file saving.

The AES-256 ZIP includes supported originals, even private assets, managed files and their retained versions, including archived files, plus available sidecars, album YAML and photo metadata. Hidden files, symlinks and unsupported formats are skipped. For full recovery including accounts, settings and the database, stop the server and separately back up the entire Compose volume or native `.local/brandprism/` directory.

## Restore Into an Empty Library

1. Decrypt with 7-Zip, then extract `BrandPrism-library.zip` privately. Both the inner ZIP and extracted files are unencrypted. Check `manifest.json` for counts and exclusions.
2. Initialize and stop a fresh destination. Use another checkout for native setup or add `-p brandprism-recovery` to every Compose command to isolate the new volume.
3. Copy each available folder’s contents to the matching path below, preserving subfolders and app access. Start the destination, open **Index**, select **Complete Rescan** and click **Start**.

| Archive folder | Compose volume | Native path under `.local/brandprism/` |
| --- | --- | --- |
| `originals/` | `/data/originals/` | `originals/` |
| `sidecar/` | `/data/storage/sidecar/` | `sidecar/` |
| `albums/` | `/data/storage/backup/albums/` | `backup/albums/` |

Startup reads album YAML when no albums exist. It skips empty albums without filters. Missing sidecars can break album membership. Verify playback, metadata and albums before removing temporary copies. `photos.jsonl` is for reference only.

### Recover Managed Files

Use `managed/manifest.jsonl` to match each original name and version to its `entry` in `managed/files/`. Check the file's SHA-256, give a private copy a safe local name and re-upload it to Managed Files for review. Restored revisions can refer to the same stored bytes. Treat the names as metadata, never as trusted paths. Permanently overwritten versions cannot be recovered. For exact restoration of the database, approvals, version history, accounts and settings, use a stopped full-volume backup.
