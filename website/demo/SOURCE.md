# BrandPrism demo source

This release contains the modified PhotoPrism web client and the read-only Cloudflare Worker running the BrandPrism gallery. See LICENSE and NOTICE for licensing and attribution. BrandPrism changes dated December 2026 include the Spectrum interface, grouped library, batch chooser and read-only demo.

Use Node.js 24.15 or later and npm. From this directory run the following commands.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build --workspace frontend
node website/demo/rebuild.mjs
node --test website/demo/worker.test.mjs
npx wrangler@4 dev --local --config website/wrangler.jsonc
```

Open [the demo](http://127.0.0.1:8787/library/browse?view=cards). With Chrome installed, run `node website/demo/test-browser.mjs` from a second terminal. To rebuild, move the previous build/brandprism-public directory aside first.

The sample directory contains the rendered shell, public site, catalog and two preview sizes per image. The local rebuild reuses those previews for the other sizes. The hosted build generates all five sizes from the campaign originals in an isolated PhotoPrism export. The Worker runs independently of the export server. Its source, export scripts and the frontend build configuration are in this archive.

Before redistributing a modified build, supply the matching source archive at build/brandprism-public/source.tar.gz. Configure your own Worker name and hostname for hosting.
