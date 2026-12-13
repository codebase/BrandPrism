![BrandPrism — Digital asset management](design/spectrum-github.jpg)

# BrandPrism

**Your brand, in one place.** BrandPrism is a self-hosted digital asset library for creative teams. Keep logos, photos, videos and templates together. Find a file by color, media type or keyword even if you’ve forgotten its name.

[Open the live demo](https://brandprism.app/library) · [Install BrandPrism](https://brandprism.app/install) · [Connect an agent](#connect-an-agent) · [Website](https://brandprism.app/) · [Feature roadmap](docs/brandprism/README.md) · [Contribute](CONTRIBUTING.md)

> **Developer preview.** BrandPrism is an independent project built on [PhotoPrism](https://github.com/photoprism/photoprism). Use sample data in an isolated environment. The private preview supports managed files and review. Brand names are filters only. Use one trusted team per installation while workspace isolation and production hosting are in development.

## Explore the Library

Looking for a coastal campaign photo? Open **All Assets**, choose **Image**, then select the cyan swatch. Add a keyword to narrow the results. Switch to **Cards** to see file dimensions, or choose **Mosaic** to compare more shots. Tap the swatch again to clear the color and keep the rest of the search.

[![Masonry view with campaign photos, color filters and downloadable brand files](website/media/browse.jpg)](https://brandprism.app/library/browse?view=masonry)

| Available in the preview | Scope |
| --- | --- |
| Search | Combine 16 color filters with media types and text. Copy the URL to return to the same search. |
| Browse | Compare images in a stack, open any variation full size and move through the set. Switch between cards, mosaic, masonry and a responsive list. Open the details panel to see file information and search by keyword. |
| Organize | Use PhotoPrism albums, favorites, labels and optional image classification. |
| Brand | Preview logos, copy colors, try typefaces, edit SVG templates and download the BrandPrism brand or press kit. |
| Managed Files | Upload documents, artwork and video. Edit tags, usage rights, brands and campaigns across selected files. |
| Review | Submit drafts, approve or reject versions, revoke expiring links and download approved files as a ZIP. |

### Try a real approval

Sign in to the [private preview](docs/brandprism/setup.md). Open **All Assets → Managed Files** to upload a file, or use the information button on an indexed photo and choose **Manage Versions** to make a separate managed copy. Under **Review**, submit the draft and approve it as an administrator. Create a link, then upload a replacement under **History**. The replacement starts as a draft and the previous link stops working.

**Version history is on by default.** Administrators can change it under **Settings → Content → Managed Files** and see the space used by current files, previous versions and archives. See [storage and retention](docs/brandprism/setup.md#versions-and-storage) before turning it off.

## Explore the Brand

Open [Logos](https://brandprism.app/library/brand/logos) to compare the four versions of the Rails logo and download a transparent SVG or PNG. Try your headline in **Fonts**, copy a swatch from **Colors** or open a layout from **Templates**. [Brand Kits](https://brandprism.app/library/brand/kits) packages the artwork, CSS and usage guidelines in one ZIP. The [press kit](https://brandprism.app/library/brand/press) includes logos, guidelines and a short product description.

In a self-hosted library with label search enabled, tag an asset with `logo`, `palette`, `typography`, `template`, `guidelines`, `brand-kit` or `press-kit`. The corresponding section shows up to six matches under **Your Library**. Use **View All** to open the filtered library. Only the bundled BrandPrism artwork and copy go into the downloadable kits.

## Try the Website

Try the [live workspace](https://brandprism.app/library). Watch [campaign videos](https://brandprism.app/library#videos), look inside [documents and ZIP files](https://brandprism.app/library#files) or [export a photo under a file size limit](https://brandprism.app/library#download). Any files you add and changes you make stay in the current tab until you reload.

The [live gallery](https://brandprism.app/library/browse?view=cards) runs the BrandPrism web app on a read-only collection of 148 campaign images in 37 sets and 15 brand files. Search for **headphones**, open **Tangerine** and choose one of four images. Use the arrows or swipe to compare. Close the viewer to return to all four choices.

The [website guide](website/README.md) covers the public Worker and the internal site with its searchable roadmap and setup guide. To build the internal site with Node.js 22 or later, run this command and open `build/brandprism-site/index.html`.

```sh
node website/build.mjs
```

[![Compare four variations of the Tangerine campaign in the live gallery](website/demo.jpg)](https://brandprism.app/library/browse?view=cards)

[Desktop preview](website/desktop.jpg) · [Mobile preview](website/mobile.jpg) · [Design archive](design/README.md)

## Roadmap

The [38-area feature inventory](docs/brandprism/README.md) separates verified behavior from proposals and capabilities that still require testing.

| Areas | Checklist | Examples |
| --- | --- | --- |
| 1–12 | [Asset library and AI](docs/brandprism/library.md) | Imports, semantic search, AI editing, metadata, versions and provenance |
| 13–24 | [Brands and workflows](docs/brandprism/workflows.md) | Permissions, reviews, portals, licensing and delivery |
| 25–38 | [Media and platform](docs/brandprism/platform.md) | Video, templates, automation, integrations, MCP and infrastructure |

## Run Locally

Use Docker with Compose v2 and Linux containers on macOS, Windows or Linux. The [installer](https://brandprism.app/install) detects your Docker engine's architecture, verifies the x86-64 or ARM64 image archive from the [public GitHub release](https://github.com/codebase/BrandPrism/releases/tag/v0.1.0-preview.1) and loads it into Docker. Your library starts empty. No registry login is required.

Review the [shell script](https://brandprism.app/install.sh) or [PowerShell script](https://brandprism.app/install.ps1) before running it. For a manual install without executing a remote script, follow the [Compose instructions](docs/brandprism/setup.md#docker-compose).

**macOS or Linux**

```sh
curl -fsSL https://brandprism.app/install.sh | sh
```

**Windows PowerShell**

```powershell
irm https://brandprism.app/install.ps1 | iex
```

### Build from source

To work on the app, use Git and build from the checkout instead. Always specify `compose.brandprism.yaml` here. The repository's default Compose file starts the upstream development environment with test credentials.

```sh
git clone https://github.com/codebase/BrandPrism.git
cd BrandPrism
docker compose -f compose.brandprism.yaml up --build -d --wait
```

Open [your local library](http://127.0.0.1:2342/library/browse). Follow the [setup guide](docs/brandprism/setup.md) to retrieve the initial admin password privately, stop the app, build natively or run automated health checks. The two Compose projects use separate data volumes and share the same default port.

### Back Up Your Library

Sign in as an unrestricted administrator and open **Settings → Backup**. Enter the same password twice to download an AES-256 encrypted ZIP of supported originals, managed files, retained revisions, sidecars and metadata. Store the password separately. Accounts, the database and server settings require a separate full backup. See the [recovery steps](docs/brandprism/setup.md#restore-into-an-empty-library).

### Connect an Agent

Give your agent [the discovery guide](https://brandprism.app/llms.txt) or [download the skill](https://brandprism.app/brandprism-skill.zip). You can also read the [skill in this repository](skills/brandprism/SKILL.md).

> Set up a private BrandPrism library on this computer using the instructions at https://brandprism.app/install. Verify that anonymous access is blocked. Tell me how to sign in privately. Leave agent access disconnected until I approve it.

Once the library is running, [register your MCP client and approve access](docs/brandprism/setup.md#connect-an-agent). The [five DAM tools](internal/mcp/README.md#brandprism-access) require an unrestricted administrator and read metadata across the catalog. Use `mcp brands` for colors, `mcp assets` for approved or published asset records, or both to follow a designated logo to its versions. These tools cannot download files or change records. Check licensing and version approval separately.

### Focused Tests

Run these from the source root inside the development environment.

```sh
mkdir -p storage
node --test scripts/test/brandprism-local.test.mjs website/demo/worker.test.mjs
go test ./internal/mcp ./internal/auth/oauth -count=1
go test ./internal/api ./internal/server -run '^(TestServeMCP.*|TestGetLibraryBackup.*|TestWriteLibraryBackup.*|TestManagedAsset.*|TestSaveSettings|TestLogger)$' -count=1
go test ./internal/entity -run '^TestBrandPrismAssetLifecycle$' -count=1
(cd frontend && npm test -- tests/vitest/component/asset tests/vitest/component/photo/toolbar.test.js tests/vitest/component/navigation.test.js tests/vitest/page/photos.onupdate.test.js)
```

## Source Map

- [Library controls](frontend/src/component/asset/library-header.vue) and [browse page](frontend/src/page/photos.vue)
- [Asset model](internal/entity/asset.go), [versions](internal/entity/asset_version.go) and [renditions](internal/entity/asset_rendition.go)
- [Asset API](internal/api/assets.go) and [download handlers](internal/api/assets_download.go)
- [Brand model](internal/entity/brand.go) and [brand kit handlers](internal/api/public_brandkit.go)
- [Website code](website/src) and [roadmap builder](website/build.mjs)

## Upstream and License

BrandPrism began with a [PhotoPrism source snapshot](https://github.com/photoprism/photoprism/commit/596d2b6b371212d9d4c2678e82f3a87b608ea975). See [Maintaining the PhotoPrism Base](docs/brandprism/upstream.md) for the update process.

BrandPrism is distributed under the [GNU Affero General Public License v3](LICENSE). PhotoPrism® is a trademark of PhotoPrism UG. See the [upstream project](https://github.com/photoprism/photoprism) and [third-party notices](NOTICE) for attribution.
