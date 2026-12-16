# Verify a BrandPrism preview

Use this procedure for releases with GitHub attestations, starting with Preview 4. Older releases have checksums only. Use a new, empty directory and a current [GitHub CLI](https://cli.github.com/manual/gh_attestation_verify). Start with the [release page](https://github.com/codebase/BrandPrism/releases). Note the version and the source commit identified in the release notes.

## Before running anything

Download the installer you plan to use, `installers.sigstore.jsonl`, `compose.yaml` and `SHA256SUMS`. For a manual or agent installation also download the corresponding archive or ZIP. The Linux image architecture must match the Docker **server**. Check it with `docker version --format '{{.Server.Os}}/{{.Server.Arch}}'`.

Run the following command for each file you will use, replacing `install.sh` with its name. PowerShell users should start with `install.ps1`. Set `SOURCE_COMMIT` in the command to the full, independently reviewed commit hash.

```text
gh attestation verify install.sh --bundle installers.sigstore.jsonl --repo codebase/BrandPrism --signer-workflow codebase/BrandPrism/.github/workflows/brandprism-archives.yml --source-ref refs/heads/main --source-digest SOURCE_COMMIT --deny-self-hosted-runners
```

For a Linux image archive, download its own matching bundle. The same bundle covers the software inventory in SPDX JSON format. For ARM64, replace `amd64` in both filenames.

```text
gh attestation verify brandprism-linux-amd64.tar.gz --bundle brandprism-linux-amd64.tar.gz.sigstore.jsonl --repo codebase/BrandPrism --signer-workflow codebase/BrandPrism/.github/workflows/brandprism-archives.yml --source-ref refs/heads/main --source-digest SOURCE_COMMIT --deny-self-hosted-runners
```

Check that the reported repository, workflow and commit match what you selected. Stop on any missing signature, hash mismatch or unexpected publisher. An attestation identifies the build. Review the preview limitations before trusting it with files.

## Test the installers as a maintainer

Use an empty disposable Docker engine with the reviewed platform image preloaded. Never clear an existing engine to run these checks. Use a separate machine or VM if the context contains an installation. Run from the source checkout with Node.js 24.15 or later. Replace `IMAGE_ID` with the trusted full `sha256:` image ID.

```text
node scripts/test/brandprism-live-install.mjs --check IMAGE_ID
node scripts/test/brandprism-live-install.mjs --run IMAGE_ID
```

Windows needs Docker Desktop in Linux container mode and PowerShell 7. Unix uses the shell installer by default. Add `--pwsh` for the PowerShell path. This rehearsal uses a temporary home and a local Compose download. It checks private access, uploads a synthetic file, stops and reinstalls the app, and verifies its bytes. The stopped test project remains available for inspection. Test the [published downloads](setup.md#manual-install) separately.
