# Local and S3 storage for self-hosters

> [!WARNING]
> **Back up daily, after large imports and before upgrades or storage changes.** Losing a disk, bucket or database can cost you every revision. Keep a separate encrypted copy off-site, protect its credentials separately, and test a restore on an isolated installation. BrandPrism does not schedule these backups for you.

## Choose where new files go

Local storage works without any extra configuration. BrandPrism keeps uploads to **Managed Files**, agent submissions, managed snapshots of indexed photos and new versions under `storage/managed-assets`. With S3 enabled, BrandPrism writes those new files to a private bucket. Clients access the files through BrandPrism with the same permissions in either mode.

| Data | Local mode | S3 mode |
| --- | --- | --- |
| New managed files and versions | Local volume | Private bucket |
| Existing managed versions | Original location | Original location |
| Indexed originals, import folders and sidecars | Local | Local |
| Database, settings, previews and temporary files | Existing installation | Existing installation |

S3 uploads are validated and staged locally before transfer. Allow disk space for up to three simultaneous uploads, plus previews and the full temporary backup archive. The storage meter counts the recorded size of each distinct S3 file. It does not check the bucket or include provider-side version history, unfinished uploads or storage overhead.

## Enable S3

These instructions use a [source build](setup.md#build-from-source) with the S3 driver. Keep a pinned installation on its supported configuration until its release includes this feature. Avoid running two installations against the same volume or prefix.

1. Take and verify a full backup. Record the project name, volume and app build.
2. Create a private bucket. Reserve a unique prefix for this library. Block public access and use HTTPS. Grant the app only the object permissions it needs on this prefix, typically `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` and `s3:AbortMultipartUpload`. Provider-managed keys may require additional encryption permissions. Keep backup access separate. See [Amazon S3 security guidance](https://docs.aws.amazon.com/AmazonS3/latest/userguide/security-best-practices.html).
3. Store the access key ID and secret in two separate files outside the checkout, build context, library, import and originals directories. Limit access to the operator and app process. The Compose app runs as UID 10001, which must be able to read the mounted files. Use your secret manager or OS permissions. Never paste keys into Compose, Git, logs or chat.
4. In the same shell as the Compose commands, set the values below. Substitute the actual bucket, region and absolute host file paths. For an S3-compatible server, set its HTTPS origin and check whether it needs path-style addressing.

```sh
export BRANDPRISM_ASSET_STORAGE=s3
export BRANDPRISM_S3_BUCKET=example-private-library
export BRANDPRISM_S3_REGION=us-east-1
export BRANDPRISM_S3_PREFIX=brandprism
export BRANDPRISM_S3_ACCESS_KEY_ID_FILE=/etc/brandprism/keys/access-id
export BRANDPRISM_S3_SECRET_ACCESS_KEY_FILE=/etc/brandprism/keys/secret-key

# Only for providers requiring these options
# export BRANDPRISM_S3_ENDPOINT=https://objects.example.org
# export BRANDPRISM_S3_PATH_STYLE=true
```

Use the [S3 overlay](../../compose.brandprism.s3.yaml) with the base Compose file in the original source checkout. Confirm that `brandprism` is the intended source project. Keep these settings and both files together for subsequent rebuilds.

```sh
docker compose -p brandprism -f compose.brandprism.yaml -f compose.brandprism.s3.yaml config --quiet
docker compose -p brandprism -f compose.brandprism.yaml -f compose.brandprism.s3.yaml up --build -d --wait
```

Native servers and `scripts/brandprism-local.mjs` accept the same variables. File paths must be absolute and readable inside the server's environment. For temporary credentials, also set `BRANDPRISM_S3_SESSION_TOKEN_FILE` to the mounted token path. The Compose example mounts only the two long-lived credential files. The driver reads files on each request. Recreate the container if a replaced secret file is still bound to its old contents.

The endpoint is optional for AWS. Use an origin without a bucket, path, query or embedded credentials. Plain HTTP is accepted only for literal loopback addresses in local tests. The prefix defaults to `brandprism`. Use slash-separated segments that begin with a letter, digit, underscore or hyphen and contain only those characters or dots.

The server checks settings and credential files at startup. Test actual bucket access before accepting uploads. The service must support signed requests, private metadata, ETags, conditional reads, byte ranges, SHA-256 checksums and [conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html) on single uploads and multipart completion. Files over 16 MiB use [multipart uploads](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html). Configure cleanup for abandoned multipart uploads. Never expire objects still referenced by BrandPrism.

## Verify and switch safely

1. As an administrator, check **Settings → Content → Managed Files** for the destination of new uploads.
2. Upload a test logo, add a replacement, then download and compare both versions. Try a video larger than 16 MiB if your upload limit permits. Check its playback and seeking.
3. Download an encrypted export and [verify the managed inventory](setup.md#verify-managed-files-offline). Confirm an existing local file still opens.

To put new uploads back on disk, set `BRANDPRISM_ASSET_STORAGE=local` and recreate the app with **both** Compose files and all the same S3 settings. Leave the local volume attached in either mode. Changing modes never moves or deletes old versions. Restoring a version reuses the original bytes.

The database binds each S3 reference to its endpoint, region, bucket and prefix. Keep those values stable and rotate credentials separately. You can configure one S3 location per library. A changed location or missing object can prevent reads and exports. The app will not silently substitute a local copy. There is no automatic bucket migration. For a different location, verify a portable export while the original store is available and follow the [manual import procedure](setup.md#restore-into-an-empty-library).

### Optional compatibility test

On December 16, 2026, the BrandPrism storage driver passed the same tests against **RustFS 1.0.7** and **SeaweedFS 4.58** on Linux ARM64 with Docker Desktop. Both servers handled 4 KiB uploads and 17 MiB multipart uploads. They refused duplicate object keys, preserved SHA-256 metadata and returned the requested bytes across a part boundary. The driver could still read and verify each complete file after switching new writes to local storage. Deleting the fixtures left no objects or unfinished uploads.

To repeat the [provider checks](../../scripts/test/brandprism-s3_test.go), use the repository root, Node.js 24.15+, Go 1.27 and a local Linux Docker engine on AMD64 or ARM64.

```sh
node scripts/test/brandprism-s3.mjs --run
```

The [runner](../../scripts/test/brandprism-s3.mjs) downloads digest-pinned images as needed. It creates a fresh bucket with temporary credentials in each isolated container. Only loopback is available inside the container. The runner publishes no ports, mounts only the test binary read-only and removes the container and in-memory test data on completion. It never opens your library or uses your S3 configuration. Separately verify HTTPS, access policy and recovery against your intended provider before going live.

## Recover a complete installation

- **Freeze writes.** Stop the app and any other writers. Save the entire data volume or native data directory, including indexed originals, sidecars, configuration, local managed files, the database and any journal files. Include external mounts and a consistent database backup if you run a separate database server.
- **Capture the bucket at the same recovery point.** Preserve all referenced objects, keys and metadata, including historical and archived files. Keep the original endpoint, region, bucket and prefix settings with the backup. Keep credentials and encryption keys separately recoverable. Verify both copies before resuming writes.
- **Keep multiple recovery points.** Use independent storage and backup credentials. A local snapshot or [bucket versioning](https://docs.aws.amazon.com/AmazonS3/latest/userguide/Versioning.html) can help with mistakes. A copy on another machine or site also protects against losing the entire host.
- **Rehearse recovery.** Restore a copy of the database, files and configuration with the matching application build in an isolated environment. For full S3 recovery, reproduce the original location and keys in isolation with the same endpoint identity, or test against the original bucket with read-only access. Keep the test instance away from production write credentials. Verify sign-in, permissions, current and archived files, earlier revisions and checksums. Record the recovery time. Reading the live bucket alone does not prove the backup copy can be restored.

**Settings → Backup** creates a portable encrypted export of supported files and metadata, including referenced local and S3 versions. A missing or corrupt managed file stops the export. Store the password separately. Recovering accounts, permissions, approvals, settings and activity history requires the full database and installation backup above. See the [export and recovery guide](setup.md#download-an-encrypted-backup).
