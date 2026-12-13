# Run a Private BrandPrism Library

Use Docker Compose on Windows, macOS or Linux for a local developer preview. The app builds from this checkout and starts with an empty SQLite library at [127.0.0.1:2342](http://127.0.0.1:2342/). The demo on brandprism.app uses a separate read-only sample library. These local launchers use HTTP on loopback. Keep them off the public internet and use sample files.

## Docker Compose

Install Git and Docker with Compose v2. On Windows select Linux containers in Docker Desktop. The build targets Linux on x86-64 and ARM64 and includes FFmpeg and ExifTool. A first build downloads the base images and locked dependencies. You can skip the first two commands from an existing checkout.

```sh
git clone https://github.com/codebase/BrandPrism.git
cd BrandPrism
docker compose -f compose.brandprism.yaml config --quiet
docker compose -f compose.brandprism.yaml up --build -d --wait
docker compose -f compose.brandprism.yaml ps
```

Specify `-f compose.brandprism.yaml` each time. Plain `docker compose up` selects the inherited development stack, which has test credentials and additional services.

Sign in as **admin**. On first startup the app creates a random password in the container's private volume. Only run this command in a private terminal to read it. Keep its output out of support logs, screenshots and chat.

```sh
docker compose -f compose.brandprism.yaml exec -T app cat /data/admin-password
```

Change the password after signing in. The file contains only the initial password. Changing the file does not reset the account. Keep it with the volume, as the launcher refuses to initialize a second password for existing data.

Stop the server with `docker compose -f compose.brandprism.yaml down`. The named volume retains the originals, database, configuration and bootstrap credential. Removing volumes deletes this state. Stop the server before taking a complete backup of the volume. Re-run the build command after updating the checkout.

If the port is in use, set `BRANDPRISM_PORT` before starting the app. In PowerShell use `$env:BRANDPRISM_PORT = "24500"`. On macOS or Linux use `export BRANDPRISM_PORT=24500`. Visit [127.0.0.1:24500](http://127.0.0.1:24500/) in this example.

## Native Development

On macOS or Linux, install Node.js 24.15+ LTS or 26+, npm 9+, Go 1.27 or a Go installation with automatic toolchain downloads, a C compiler, pkg-config, libvips and the TensorFlow C development library. Install FFmpeg and ExifTool for video indexing and metadata. On macOS with Xcode Command Line Tools and Homebrew, use `brew install go pkg-config vips libtensorflow ffmpeg exiftool` for the native dependencies. The launcher recognizes Intel and Apple Silicon Homebrew prefixes. For Windows use Compose or a Linux filesystem in WSL.

```sh
node scripts/brandprism-local.mjs doctor
node scripts/brandprism-local.mjs start
```

The first start installs missing dependencies, builds the client and server if needed and runs the app in the foreground. The private directory `.local/brandprism/` holds the SQLite library, originals and the initial `admin-password` file. Read that file privately to sign in as **admin**. Stop the server with Ctrl+C. After a source change, run `node scripts/brandprism-local.mjs setup` to rebuild without starting. If the lockfile changed, run `npm ci --ignore-scripts --no-audit --no-fund` before rebuilding.

Both paths use password authentication, session-bound previews and a separate private data directory. WebDAV and optional AI classification are disabled. If the launcher reports an ownership problem or configuration override, review the indicated file and back up existing data before changing anything.

## Agent Checks

Use the [BrandPrism skill](../../skills/brandprism/SKILL.md) for installation and read-only lookups. The five DAM tools at `/api/v1/mcp` require an unrestricted administrator. Grant only `mcp brands` for palettes or `mcp assets` for managed file metadata. Approvals are checked at the time of each call. These grants cover a single team's catalog.

Agents can run the Compose commands without reading credentials. Wait for a healthy container, then report the URL and how the owner can retrieve the initial password. Never print the password, session cookie or access token in a report. No Python package is required.

With Node.js available, use `node scripts/brandprism-local.mjs status` for either running installation. Use the same port as the server. The command checks the operational status, password mode and denied anonymous access to both the photo and DAM asset APIs. It exits nonzero if any check fails. A normal response looks like this.

```json
{"ok":true,"url":"http://127.0.0.1:2342/","reachable":true,"operational":true,"private":true,"anonymousPhotosStatus":401,"anonymousAssetsStatus":401}
```

The native `doctor` command also returns JSON. Check `checks` for required tools and `media` for optional FFmpeg and ExifTool versions. Run `node --test scripts/test/brandprism-local.test.mjs` to exercise isolation, credential permissions and the health checks without starting the application.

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
