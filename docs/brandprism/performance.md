# Large libraries

These changes apply to source builds. See [runtime profiles](runtime.md) for the lean and full containers.

## Managed files

`GET /api/v1/assets` orders records by modification time and numeric ID, both descending. Use the value of the response header `X-Next-Cursor` as the next request's `cursor` parameter. Keep the same search filters. An empty value ends the list. Older clients can still use `offset`. Option comparisons use their existing offset flow. With a cross-origin browser client, add `X-Next-Cursor` to your existing `PHOTOPRISM_CORS_EXPOSE` list for approved origins.

A cursor is a position in a changing list. Each request checks the current permissions and usage rights. Updates during a scroll can move an item to an earlier page. Refresh to see new or edited items. De-duplicate by UID across pages.

`PUT /api/v1/assets/batch` accepts a JSON object containing `Items`, an array of up to 50 edits. Each edit needs a unique `UID`, the current numeric file `Version`, and at least one of `Keywords`, `BrandID` or `CampaignID`. Send at most 512 KiB. Invalid envelopes and duplicate IDs fail before writing. An accepted request returns `Results` with a `UID` and HTTP `Status` per item in input order. Check every result. A successful metadata edit returns the asset to draft and follows the same approval, sharing and audit rules as an individual edit. File version checks detect replacement files. They do not resolve competing edits to metadata on the same file version.

Each edit commits independently. If a request disconnects, reload the affected records before deciding which edits to retry. The browser queues uploads separately, starting the first alone, allowing two files up to 16 MiB each in parallel, and sending larger files one at a time.

## Search and disk space

- Build with `sqlite_fts5` for indexed literal substring searches. Existing SQLite databases build their initial index synchronously on migration. Allow time and free disk space for the initial transaction. Back up and test the upgrade on a copy first.
- A pending row table captures writes, including writes made while running a previous binary. The index is refreshed in bounded batches during saves and searches. Pending rows are also considered by the query. The original escaped filters and visibility checks still apply. Short searches, very common terms and databases without the extension can use the ordinary query.
- The managed preview cache lives under `managed-previews` in the configured cache directory. It holds private, disposable images. Allow up to 2 GiB for list thumbnails, 768 MiB for comparisons and 1 GiB for exports, plus headers, filesystem allocation and temporary writes. Most slots start empty. A collision just replaces a cached image.
- Preserve permissions on the cache directory. It can retain derived pixels after an asset is archived. Purge the directory while the app is stopped when a retention policy requires removal. It can be regenerated from the original files. Access to assets is always checked by the application.
- Gallery views mount a window of rows and keep nearby items ready for scrolling. The client still holds loaded metadata for navigation and selection. Large masonry grids still recalculate layout after a resize. Settings and other secondary screens need a network connection on first use.

## Repeatable checks

Use a clean checkout with the development tools and dependencies installed. Run one API test process at a time in each checkout. The test harness cleans shared SQLite filenames in the package directory.

```sh
go test -tags sqlite_fts5,no_tensorflow ./internal/entity -run 'TestAssetTermIndex|TestAssetSearch' -bench BenchmarkAssetSearch -benchtime=5x
go test -tags no_tensorflow ./internal/entity -run 'TestAssetTermIndex|TestAssetSearch'
BRANDPRISM_SCALE_TEST=1 go test -tags sqlite_fts5,no_tensorflow ./internal/api -run '^TestAssetScaleRehearsal$' -v -count=1
go test -tags sqlite_fts5,no_tensorflow ./internal/api -run 'TestAssetBatchAndCursor|TestAssetCache' -bench BenchmarkAssetPreview -benchtime=8x
node frontend/scripts/gallery-smoke.mjs
```

The handler rehearsal inserts 100,000 synthetic metadata records and measures 40 warm, serial authenticated requests per query including JSON encoding. The gallery smoke test uses synthetic records in Chromium and verifies scroll reachability and mounted item counts. The preview benchmark compares decoding a 2,048 × 1,536 synthetic JPEG with reading a cached comparison image. These tests exclude production media transfer, concurrent users, real-world storage latency, cold starts and model execution. Measure those separately before sizing a host.
