![BrandPrism — Digital asset management](design/spectrum-github.jpg)

# BrandPrism

**BrandPrism is the shared brand library for humans and AI agents.** Self-host it for free. Give each agent one brand, the approved artwork and a brief. Review drafts and request changes before anything goes live. Keep logos, photos, videos and templates together. Find a file by color, media type or keyword, compare versions and share the approved one.

[Open the live demo](https://brandprism.app/library) · [Install BrandPrism](https://brandprism.app/install) · [Connect an agent](#connect-an-agent) · [Website](https://brandprism.app/) · [Feature roadmap](docs/brandprism/README.md) · [Contribute](CONTRIBUTING.md)

> **Developer preview.** BrandPrism is an independent project built on [PhotoPrism](https://github.com/photoprism/photoprism). Use sample data on a private network with one trusted team per installation. Library filters organize files. Use a registered agent to restrict MCP access to one saved brand.

## Set up with an agent

Send the website or this repository to an agent that can run commands on your computer. Try this first request.

> Set up https://github.com/codebase/BrandPrism on this computer. Reuse my existing library. For a new library, help me choose local disk or S3 before installing. Connect to my brand and show me my colors. Leave sign-in and approval to me.

**Agents can [start here](scripts/AGENTS.md)** or use the [standalone toolkit](https://brandprism.app/brandprism-agent.zip) and [checksum](https://brandprism.app/brandprism-agent.zip.sha256). From this checkout, use Node.js 24.15+ and a running Docker engine with Compose v2 and Linux containers for new installs.

**Where do files go?** The quick installer uses local disk. Your agent can [compare storage options](scripts/AGENTS.md#choose-storage) and check S3 settings without reading credentials. For new managed files, you can [configure a private S3 bucket](docs/brandprism/storage.md). Back up your database and existing local files separately. Copy a setup prompt for [local disk](https://brandprism.app/install#agent-local), [S3 planning](https://brandprism.app/install#agent-s3) or [help choosing](https://brandprism.app/install#agent).

For local setup and a first color check, run

```sh
node scripts/brandprism-agent.mjs start --install --open --colors
```

The helper checks for a private library first. In the browser, [choose one kit and approve access](https://brandprism.app/install#agent-approval). Your agent verifies the kit and reports its saved colors. Keep passwords and permissions in your hands. For a read-only installation check, use `node scripts/brandprism-agent.mjs discover`.

## Explore the Library

Looking for a coastal campaign photo? Open **All Assets**, choose **Image**, then select the cyan swatch. Add a keyword to narrow the results. Switch to **Cards** to see file dimensions, or choose **Mosaic** to compare more shots. Tap the swatch again to clear the color and keep the rest of the search.

<a href="https://brandprism.app/library/browse?view=masonry">
  <picture>
    <source media="(max-width: 600px)" srcset="design/browse-mobile.jpg">
    <img src="design/browse.jpg" alt="Masonry view with campaign photos, color filters and downloadable brand files">
  </picture>
</a>

| Available in the preview | Scope |
| --- | --- |
| Search | Combine 16 color filters with media types and text. Copy the URL to return to the same search. |
| Browse | Compare images in a stack, open any variation full size and move through the set. Switch between cards, mosaic, masonry and a responsive list. Open the details panel to see file information and search by keyword. |
| Organize | Use PhotoPrism albums, favorites, labels and optional image classification. |
| Brand | Preview logos, copy colors, try typefaces, edit SVG templates and download the BrandPrism brand or press kit. |
| Managed Files | Upload documents, artwork and video. Edit tags, usage rights, brands and campaigns across selected files. |
| Brand kits and agents | Save your identity, connect a client to one brand and send new graphics to a human reviewer. |
| Review | Submit drafts, approve or reject versions, revoke expiring links and download approved files as a ZIP. |

### Try a real approval

Sign in to [your local library](docs/brandprism/setup.md). Open **All Assets → Managed Files** to upload a file, or use the information button on an indexed photo and choose **Manage Versions** to make a separate managed copy. Under **Review**, submit the draft and approve it as an administrator. Create a link, then upload a replacement under **History**. The replacement starts as a draft and the previous link stops working.

**Bringing a whole campaign?** Open **Managed Files → Import**. Expand a folder or ZIP, select individual files or branches, then choose a brand, campaign, collection and destination folder. Keep the source hierarchy or flatten it. Check duplicates before saving. Use **Expand** on a stored ZIP to import selected contents without changing the original.

A local agent can [preview and resume a folder or ZIP import](scripts/AGENTS.md#import-a-local-folder-or-zip) with your permission. Try “Preview my Launch folder, skip duplicates, and submit the photos to Summer/Social for review.” Agent submissions stay under human review.

**Version history is on by default.** Administrators can change it under **Settings → Content → Managed Files** and see the space used by current files, previous versions and archives. See [storage and retention](docs/brandprism/setup.md#versions-and-storage) before turning it off.

## Explore the Brand

Open [Logos](https://brandprism.app/library/brand/logos) to compare the four versions of the Rails logo and download a transparent SVG or PNG. Try your headline in **Fonts**, copy a swatch from **Colors** or open a layout from **Templates**. [Brand Kits](https://brandprism.app/library/brand/kits) packages the artwork, CSS and usage guidelines in one ZIP. The [press kit](https://brandprism.app/library/brand/press) includes logos, guidelines and a short product description.

In your private library, create a [saved brand kit](docs/brandprism/setup.md#prepare-the-brand) for your team. Select it in the sidebar’s brand pages to compare approved logos, copy colors, download CSS or read the same guidelines your [agents](#connect-an-agent) use. **Download Kit** packages the saved identity, available approved logos and their usage terms. The public demo uses bundled BrandPrism examples.

## Try the Demo

Try the [live workspace](https://brandprism.app/library). Watch [campaign videos](https://brandprism.app/library#videos), look inside [documents and ZIP files](https://brandprism.app/library#files) or [export a photo under a file size limit](https://brandprism.app/library#download). Any files you add and changes you make stay in the current tab until you reload.

The [live gallery](https://brandprism.app/library/browse?view=cards) runs the BrandPrism web app on a read-only collection of campaign images and brand files. Search for **headphones**, open **Tangerine** and choose one of four images. Use the arrows or swipe to compare. Close the viewer to return to all four choices.

[![Compare four variations of the Tangerine campaign in the live gallery](design/variations.jpg)](https://brandprism.app/library/browse?view=cards)

[Desktop preview](design/browse.jpg) · [Mobile preview](design/browse-mobile.jpg) · [Brand artwork](design/README.md)

## Roadmap

The [38-area feature inventory](docs/brandprism/README.md) separates verified behavior from proposals and capabilities that still require testing.

| Areas | Checklist | Examples |
| --- | --- | --- |
| 1–12 | [Asset library and AI](docs/brandprism/library.md) | Imports, semantic search, AI editing, metadata, versions and provenance |
| 13–24 | [Brands and workflows](docs/brandprism/workflows.md) | Permissions, reviews, portals, licensing and delivery |
| 25–38 | [Media and platform](docs/brandprism/platform.md) | Video, templates, automation, integrations, MCP and infrastructure |

## Run Locally

The **v0.1.0-preview.5** release restricts connections to private WebDAV servers, reduces upload memory use and stops queued uploads when storage fills up. [Check the signatures and software inventories](docs/brandprism/verify-release.md) before installing. [Upgrade an existing preview](docs/brandprism/setup.md#guided-install--maintenance) with the release manager. Keep the original Compose file and volume.

Use Docker with Compose v2 and Linux containers on macOS, Windows or Linux. The [installer](https://brandprism.app/install) detects your Docker engine's architecture, verifies the x86-64 or ARM64 image archive from the [public GitHub release](https://github.com/codebase/BrandPrism/releases/tag/v0.1.0-preview.5) and loads it into Docker. Your library starts empty. No registry login is required.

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

For development, use Git, Node.js 24.15+ and a local Docker engine with Compose v2. From an existing checkout, run just the last command.

```sh
git clone https://github.com/codebase/BrandPrism.git brandprism-source
cd brandprism-source
node scripts/brandprism-source.mjs --yes
```

The source project has its own volume and no automatic updates. Both projects default to port 2342. To keep the pinned release running, [set `BRANDPRISM_PORT`](docs/brandprism/setup.md#build-from-source) to a free port before launching. If the matching source app is already running, the launcher performs a read-only check.

On success, open the returned `setupURL` and follow the [private sign-in steps](docs/brandprism/setup.md#build-from-source). The [health check](docs/brandprism/setup.md#agent-checks) reports `"capabilities":{"guidedAgents":1,"assetReview":1}` on a verified current build. The older first preview omits those flags.

For manual checks, use `docker compose -p brandprism -f compose.brandprism.yaml ps`. The default Compose file starts the upstream development environment with test credentials.

### Back Up Your Library

Self-hosted source builds store managed files locally by default. You can [use a private S3 bucket](docs/brandprism/storage.md) for new uploads and versions. Existing files stay where they are.

> [!WARNING]
> **Back up daily, after large imports and before upgrades.** Keep an encrypted off-site copy of the database, configuration, local files and any S3 objects together at the same recovery point. Test a restore regularly.

Sign in as an unrestricted administrator and open **Settings → Backup**. Enter the same password twice to download an AES-256 encrypted ZIP of supported originals, managed files, retained revisions, sidecars and metadata. Store the password separately. Accounts, the database and server settings require a separate full backup. See the [recovery steps](docs/brandprism/setup.md#restore-into-an-empty-library).

### Connect an Agent

For ongoing work, use [an interactive session or generated MCP client settings](scripts/AGENTS.md#continue-working). The local helper supports a shell or MCP over stdio. Each new connection asks for browser approval. It never stores access tokens.

To set up a client manually, open **Settings → Agents** in your private library. [Register a client](docs/brandprism/setup.md#connect-an-agent) for one saved brand and approve the connection in your browser. Choose whether it can read approved asset details, download files, submit work or revise its own unapproved submissions. Check its activity and review new files before publication.

Give your agent the [checkout skill](skills/brandprism/SKILL.md) or [discovery guide](scripts/llms.txt). With the brand kit and approved materials in place, try this request.

> Connect to BrandPrism and retrieve our official identity. Redesign the homepage using approved assets licensed for the web. Save each new graphic for human review, list the exact source versions you used and return the review IDs. Leave the live site unchanged.

Open the submission in [Managed Files](docs/brandprism/setup.md#check-the-artwork-and-its-sources). Choose **Preview File** to inspect the artwork beside the review panel on desktop. Expand **Agent-reported sources** to check the version and usage rights of each declared input. BrandPrism flags changes to those files or terms when you reopen the review.

**Follow a campaign.** [Export your connection profile](docs/brandprism/setup.md#export-a-connection-profile), then run the following from a matching checkout with Node.js 24.15+ and grant access in your browser.

```sh
node scripts/brandprism-connect.mjs /path/to/brandprism.json --watch=brief,review,asset,rights
```

Choose only topics your agent can read. The [MCP guide](internal/mcp/README.md#brandprism-access) covers concept search, previews, permissions and revision checks. The [downloadable skill](https://brandprism.app/brandprism-skill.zip) matches the prebuilt release. The public demo has no MCP endpoint.

### Focused Tests

Run these from the source root inside the development environment. The [installer checks](docs/brandprism/setup.md#verify-installer-files) use local fixtures, Info-ZIP and PowerShell.

```sh
mkdir -p storage
node --test scripts/test/brandprism-local.test.mjs scripts/test/brandprism-install.test.mjs scripts/test/brandprism-release.test.mjs scripts/test/brandprism-source.test.mjs scripts/installation.test.mjs
go test ./internal/mcp ./internal/auth/oauth -count=1
go test ./internal/api ./internal/server -run '^(TestAgentSettings|TestAgentReviewFlow|TestSavedBrandKit|TestServeMCP.*|TestGetLibraryBackup.*|TestWriteLibraryBackup.*|TestManagedAsset.*|TestSaveSettings|TestLogger)$' -count=1
go test ./internal/entity -run '^TestBrandPrismAssetLifecycle$' -count=1
(cd frontend && npm test -- tests/vitest/component/asset tests/vitest/component/photo/toolbar.test.js tests/vitest/component/navigation.test.js tests/vitest/page/photos.onupdate.test.js)
```

## Source Map

- [Library controls](frontend/src/component/asset/library-header.vue) and [browse page](frontend/src/page/photos.vue)
- [Asset model](internal/entity/asset.go), [versions](internal/entity/asset_version.go) and [renditions](internal/entity/asset_rendition.go)
- [Asset API](internal/api/assets.go) and [download handlers](internal/api/assets_download.go)
- [Brand model](internal/entity/brand.go) and [brand kit handlers](internal/api/public_brandkit.go)
- [Installer packaging](scripts/installation.mjs) and [release checks](scripts/installation.test.mjs)

## Upstream and License

BrandPrism began with a [PhotoPrism source snapshot](https://github.com/photoprism/photoprism/commit/596d2b6b371212d9d4c2678e82f3a87b608ea975). See [Maintaining the PhotoPrism Base](docs/brandprism/upstream.md) for the update process.

BrandPrism is distributed under the [GNU Affero General Public License v3](LICENSE). PhotoPrism® is a trademark of PhotoPrism UG. See the [upstream project](https://github.com/photoprism/photoprism) and [third-party notices](NOTICE) for attribution.
