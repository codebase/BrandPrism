# BrandPrism website and gallery

[Website](https://brandprism.app/) · [Read-only app](https://brandprism.app/library/browse?view=cards) · [Demo source](https://brandprism.app/source.tar.gz) · [Social preview](../design/spectrum-og.jpg)

The public Cloudflare Worker serves the Spectrum website and the Vue application. Its gallery contains 37 groups of four AI-generated images. Search, filters and sorting return one cover per group. Opening a cover reveals all four variations. The viewer follows the group until you close it.

Search for [wave](https://brandprism.app/library/browse?view=cards&q=wave) to compare the four 2304 × 1024 Prism Wave and four 1536 × 768 Color Rhythm images generated with MOSS on Comfy Cloud. The homepage and social cards use the [overlapping glass panels](../design/spectrum.png) generated with GPT Image. The website serves a lossless WebP of the same artwork.

The demo has no accounts, uploads, paid generation or live library connection. Its [Worker](demo/worker.mjs) only accepts GET and HEAD requests. It serves the approved previews and public metadata through a limited set of routes.

The [Brand section](https://brandprism.app/library/brand/logos) uses the same Rails logo and Spectrum palette as the app and site. Direct links under `/library/brand/` open `logos`, `colors`, `fonts`, `templates`, `guidelines`, `kits` or `press`. The browser renders transparent PNGs and builds ZIP files from the bundled BrandPrism resources. The self-hosted app also displays matching tagged assets in each section.

The [library section](https://brandprism.app/#library) shows the demo in Masonry view on desktop and phones. The [What’s next section](https://brandprism.app/#next) illustrates the self-hosted workflow and planned AI features using the Tangerine campaign. Keep planned features out of the structured list of available software features until they ship. The public build never reads the project checklists.

## Build the public site

Use a clean output directory. From the repository root, build the Go executable with the [native setup](../docs/brandprism/setup.md#native-development). Install Node.js 24.15 or later, npm and Wrangler 4.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build --workspace frontend
node website/build.mjs --public
BRANDPRISM_BIN=./.local/brandprism/photoprism node website/demo/build.mjs
node website/demo/source.mjs
npx wrangler@4 dev --local --config website/wrangler.jsonc
```

Open [the local Worker](http://127.0.0.1:8787/). To build again, move the previous build/brandprism-public directory aside. The build checks for stale files before publishing.

- Add approved artwork to [the gallery](demo/art) and describe every image in [the catalog](demo/art.json). Use a common group ID and list the preferred cover first.
- The [exporter](demo/export.mjs) indexes an isolated copy through the local PhotoPrism binary. It validates original hashes, exports five JPEG sizes per image and limits metadata to public fields.
- [Source packaging](demo/source.mjs) uses a list of tracked client files, the Worker, build scripts, public sample data and licensing information. Stage new frontend files before packaging. See [standalone build instructions](demo/SOURCE.md).
- Review [the deployment target](wrangler.jsonc), then publish the tested build with `npx wrangler@4 deploy --config website/wrangler.jsonc`. Check the source archive, canonical URL, social preview and gallery on the live domain.

## Internal preview

This build includes a searchable roadmap, repository links and setup instructions. Its demo links target the local Worker. Keep this output private.

```sh
node website/build.mjs
python3 -m http.server 4173 --bind 127.0.0.1 --directory build/brandprism-site
```

Open [the internal website](http://127.0.0.1:4173/). The [layout](src/layout.html), [home page](src/index.html) and [styles](src/styles.css) are shared. The roadmap is generated from the [project checklists](../docs/brandprism).

## Verification

Build both outputs and run the local Worker. The browser tests use Playwright and Chrome.

```sh
node website/test-browser.mjs
node --test website/demo/worker.test.mjs
EXPECTED_COUNT=37 node website/demo/test-browser.mjs
BASE_URL=https://brandprism.app EXPECTED_COUNT=37 node website/demo/test-browser.mjs
```

The tests cover public metadata, internal navigation, all seven brand sections, artwork previews, type samples, gallery search, swatches, reset, list margins, mosaic thumbnails, choosing a variation, full-screen navigation and returning to the gallery.
