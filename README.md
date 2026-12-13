![BrandPrism — Digital asset management](design/spectrum-github.jpg)

# BrandPrism

**Find it in color.** BrandPrism is a self-hosted digital asset library for creative teams. Use a color swatch, a media type and a few keywords to find an image even if you’ve forgotten its filename.

[Explore the library](#explore-the-library) · [Run locally](#run-locally) · [Website](website/README.md) · [Feature roadmap](docs/brandprism/README.md) · [Contribute](CONTRIBUTING.md)

> **Developer preview.** BrandPrism is an independent project built on [PhotoPrism](https://github.com/photoprism/photoprism). Use sample data in an isolated environment. Brand-level permissions, approval workflows and public asset delivery still need end-to-end validation.

## Explore the Library

Looking for a coastal campaign photo? Open **All Assets**, choose **Image**, then select the cyan swatch. Add a keyword to narrow the results. Switch to **Cards** to see file dimensions, or choose **Mosaic** to compare more shots. Tap the swatch again to clear the color and keep the rest of the search.

![The running BrandPrism developer build showing filters and PhotoPrism sample images](design/library.jpg)

| Available in the preview | Scope |
| --- | --- |
| Search | Combine 16 color filters with media types and text. Copy the URL to return to the same search. |
| Browse | Open previews, inspect metadata and switch between cards, mosaic and list views. |
| Organize | Use PhotoPrism albums, favorites, labels and optional image classification. |
| Developer tools | Test DAM version lookup, draft defaults and soft deletion. Version records include fields for an AI model and prompt. |

The PhotoPrism media index and general-purpose DAM records are separate. Connecting them is the first milestone in the [delivery plan](docs/brandprism/README.md#delivery-sequence).

## Try the Website

The [Spectrum website](website/README.md) includes eight interactive samples, a searchable roadmap and the setup guide. You only need Node.js 22 or later to build it. From the repository root, run the following command and open `build/brandprism-site/index.html` in your browser.

```sh
node website/build.mjs
```

[![Try filtering the sample collection by color or keyword](website/demo.jpg)](website/README.md)

[Desktop preview](website/desktop.jpg) · [Mobile preview](website/mobile.jpg) · [Design archive](design/README.md)

## Roadmap

The [38-area feature inventory](docs/brandprism/README.md) separates verified behavior from proposals and capabilities that still require testing.

| Areas | Checklist | Examples |
| --- | --- | --- |
| 1–12 | [Asset library and AI](docs/brandprism/library.md) | Imports, semantic search, AI editing, metadata, versions and provenance |
| 13–24 | [Brands and workflows](docs/brandprism/workflows.md) | Permissions, reviews, portals, licensing and delivery |
| 25–38 | [Media and platform](docs/brandprism/platform.md) | Video, templates, automation, integrations, MCP and infrastructure |

## Run Locally

Clone the private repository with your GitHub account and open its root directory. You’ll need Docker with Compose. The included Compose file is for local development and contains development credentials. Keep it on a trusted machine with the default loopback bindings.

```sh
git clone https://github.com/codebase/BrandPrism.git
cd BrandPrism
docker compose up -d --build photoprism
docker compose exec photoprism bash
```

Inside the development container, build both parts of the application and start the server.

```sh
make -C frontend install
make build-js
make build-go
./photoprism start
```

Open [the local library](http://localhost:2342/library/browse). Use the development account configured in [compose.yaml](compose.yaml). To try the filters, upload a few images from [the sample directory](assets/samples/). Stop the server with Ctrl+C, exit the container shell and run `docker compose down` from the host.

### Focused Tests

Run these from the source root inside the development environment.

```sh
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
