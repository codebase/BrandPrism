# BrandPrism demo source

This release contains the modified PhotoPrism web client and the read-only Cloudflare Worker running the BrandPrism gallery. See LICENSE and NOTICE for licensing and attribution. BrandPrism changes dated December 2026 include the Spectrum interface, grouped library, batch chooser and read-only demo.

Use Node.js 24.15 or later and npm. Install the optional WebP encoder `cwebp` before building to generate the compact Masonry previews. From this directory run the following commands.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build --workspace frontend
node website/demo/rebuild.mjs
node --test website/demo/worker.test.mjs
npx wrangler@4 dev --local --config website/wrangler.jsonc
```

Open [the demo](http://127.0.0.1:8787/library/browse?view=cards). With Chrome installed, run `node website/demo/test-browser.mjs` from a second terminal. To rebuild, move the previous build/brandprism-public directory aside first.

The homepage opens the workspace at /library. To include that demo, unpack the [workspace source](https://brandprism.app/brandprism-preview.zip) and both [artwork part 1](https://brandprism.app/art-1.zip) and [artwork part 2](https://brandprism.app/art-2.zip) in this directory after running `node website/demo/rebuild.mjs`. Keep existing files when extracting. Run `node website/preview/build.mjs --production` before starting Wrangler. The gallery at /library/browse works independently.

The sample directory contains the rendered shell, public site, catalog and one sanitized preview per image. To keep the download within the Worker asset limit, larger collections can include compact WebP copies of the `fit_1280` JPEGs. The packager keeps the JPEG when it is smaller. If needed, it reduces the longer side to 1024 or 800 pixels. The hosted gallery keeps its full set of previews.

The local rebuild uses `@napi-rs/canvas` from the locked frontend dependencies to restore JPEGs and center-crop 224px and 500px square tiles. Keep npm’s optional packages enabled for the native canvas module. The other two uncropped JPEG routes reuse the bundled preview. The hosted build generates all five JPEG sizes in an isolated PhotoPrism export.

Both builds use `cwebp` to generate uncropped 400-pixel-wide WebP previews from the public `fit_1280` JPEGs. Without the encoder, Masonry uses `fit_720` JPEGs.

The Worker runs independently of the export server. Its source, export scripts and the frontend build configuration are in this archive.

Before redistributing a modified build, supply the matching source archive at build/brandprism-public/source.tar.gz. Configure your own Worker name and hostname for hosting.
