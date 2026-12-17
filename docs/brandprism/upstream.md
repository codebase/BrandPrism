# Maintaining the PhotoPrism Base

BrandPrism has its own commit history. The initial source tree matches PhotoPrism [596d2b6b](https://github.com/photoprism/photoprism/commit/596d2b6b371212d9d4c2678e82f3a87b608ea975). The upstream project retains its original authorship, licenses and notices. The file [upstream-revision](upstream-revision) records the revision most recently imported.

## Selected media changes

The last full import is recorded in `upstream-revision`. Keep that marker in place until the next full sync. The following changes by Michael Mayer from [PhotoPrism](https://github.com/photoprism/photoprism) are already included. During a full import, compare the resulting files against these changes and retain any later fixes.

| Area | Included changes | PhotoPrism commits |
| --- | --- | --- |
| Exif | Read JPEG headers and PNG metadata without retaining the image payload in the normal parser. The fallback scan still has a file size limit. | `2e02b0f0`, `32ba678b`, `7e4f65d8` |
| Thumbnails | Shrink eligible JPEG and WebP images as they load and share the decode memory budget across workers. | `d9919247`, `73794bf9`, thumbnail files from `96c5a872` |
| Uploads | Spill multipart file data above 4 MiB to temporary storage and clean up on success or failure. This applies to photo and avatar uploads. Managed assets already stream their contents separately. | `d221a42a`, multipart boundary test from `e1c02937` |
| ZIP imports | Check the entry count before extraction, skip unsafe names and reject nested archives in photo uploads. | `3bd71e02`, `a8ce9bc9` |

## Review an Update

Use a clean BrandPrism checkout. Check that `origin` points to BrandPrism and `upstream` points to PhotoPrism. Add `upstream` once if it is missing.

```sh
git remote add upstream https://github.com/photoprism/photoprism.git
```

Fetch the development branch and inspect what changed since the recorded revision.

```sh
git fetch --no-tags upstream develop
base=$(cat docs/brandprism/upstream-revision)
next=$(git rev-parse upstream/develop)
git merge-base --is-ancestor "$base" "$next"
git log --oneline "$base..$next"
git diff --stat "$base" "$next"
```

If the ancestry check fails, inspect the upstream history before applying changes. If the revisions match, there is nothing to import.

## Apply the Source Changes

Start from an up-to-date local `main` and work on a review branch. This imports the file differences while keeping the two project histories separate.

```sh
git switch -c "sync/photoprism-$(git rev-parse --short "$next")" main
git diff --binary "$base" "$next" -- . \
  ':(exclude).claude' ':(exclude).agents' ':(exclude).clabot' \
  ':(exclude).github/copilot-instructions.md' ':(exclude).github/instructions' | git apply --3way --index
git status
```

Resolve conflicts and review the staged diff. Pay special attention to authentication, database hooks, migrations, navigation and the differences in project documentation. Retain upstream attributions, license notices and third-party notices. Run the [application and installer tests](../../README.md#focused-tests), plus tests for the upstream changes. After verifying the import, record the revision in the same commit.

```sh
printf '%s\n' "$next" > docs/brandprism/upstream-revision
git add docs/brandprism/upstream-revision
git diff --cached --check
git commit -m "Upstream: Import PhotoPrism $next"
git push -u origin HEAD
```

Open a pull request against BrandPrism’s `main` with a link to the PhotoPrism revision and a list of tested workflows. Keep the upstream remote local to development checkouts.
