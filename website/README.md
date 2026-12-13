# BrandPrism Website

The Spectrum website includes an interactive library of eight sample images, a searchable [feature roadmap](../docs/brandprism/README.md) and a local setup guide. It runs independently of the DAM. The demo uses AI-generated artwork with example keywords and color tags. Searches and downloads work in the browser.

[Desktop](desktop.jpg) · [Mobile](mobile.jpg) · [Library demo](demo.jpg) · [Open Graph image](../design/spectrum-og.jpg)

## Preview

Run the build from the repository root with Node.js 22 or later. It uses only Node built-ins.

```sh
node website/build.mjs
python3 -m http.server 4173 --bind 127.0.0.1 --directory build/brandprism-site
```

Open [the website](http://127.0.0.1:4173/), or open `build/brandprism-site/index.html` directly in a browser. Stop the preview server with Control+C.

## Source Files

- Edit the shared navigation, metadata and footer in [layout.html](src/layout.html).
- Edit the [home page](src/index.html), [demo tags](src/library.js) and [styles](src/styles.css).
- Keep the [setup guide](src/start.html) aligned with the project README.
- Update the three source checklists in [docs/brandprism](../docs/brandprism). The build renders their numbered sections and task lines as HTML. Search also matches subheadings.
- The artwork in [media](media) uses WebP copies of the [originals](../design). The build copies only the website assets, product screenshot, logo and license into the output directory.

## Browser Tests

The site tests use Playwright from the root workspace and a local Chrome installation. If workspace packages are missing, run `npm ci --ignore-scripts --no-audit --no-fund` at the repository root. Then run the following commands.

```sh
node website/build.mjs
node website/test-browser.mjs
```

The tests exercise search, swatches, previews, empty results, reset, roadmap filters and mobile navigation at 375 and 1440 pixels.

## Publishing

Set `SITE_URL` to the final HTTPS site URL, including any project subdirectory, when building for a host. This makes the Open Graph image URL absolute. Only serve the generated `build/brandprism-site` directory. The output contains the full product checklist and links to private source code. Review both before sharing outside the organization.
