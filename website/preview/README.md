# BrandPrism library preview

[Open live demo](https://brandprism.app/library) · [Open preview](https://preview.brandprism.app/) · [Watch videos](https://preview.brandprism.app/#videos) · [Preview documents and ZIPs](https://preview.brandprism.app/#files) · [Try library filters](https://preview.brandprism.app/#filters) · [Try image downloads](https://preview.brandprism.app/#download) · [Review queue](https://preview.brandprism.app/#review)

The preview builds on the public demo catalog and the app’s brand resources, version eligibility and ZIP functions. It uses 400 px thumbnails for browsing. Only approved original files can be exported through the interface. All sample files are public. Sample approvals, dates, rights and ownership demonstrate the interface and confer no license.

Uploads and changes live in memory for a single tab. Sharing previews have no public link or server. Reload to start over. The production Worker serves the same workspace at /library and the read-only gallery at /library/browse.

## Videos

Choose **Videos** in the Category filter to see the three campaign spots and the silent BrandPrism animation. The gallery loads JPEG posters as you browse. Select a poster or focus its card and press Space to start playback. The spots start muted. Use the sound button or the player controls to listen, and choose **Download** → **Original MP4** to save an approved clip.

## File Previews

Open **Documents & archives** in the Category filter, then select a card and open its inspector preview. The campaign ZIP contains the same photos and Markdown brief shown in the library. Local uploads stay in the browser. Replacing or restoring a version also changes the preview.

- UTF-8 Markdown and plain text previews read up to 64 KiB. The reader formats headings, lists, bold text and code blocks. Embedded HTML and remote media stay inactive.
- ZIP previews display up to 200 file names and three local thumbnails. The browser checks up to six eligible stored or deflated JPEG, PNG and WebP files, each up to 8 MiB compressed and decoded, 16 megapixels and 8192 pixels on either side. The two bundled kits use their published SVG artwork.
- The reader skips encrypted images and limits ZIP directories to 4 MiB and 20,000 entries. Unsupported files keep their original downloads and approval rules.

## Build

Use Node.js 24.15 or later and the zip command. In the full repository, generate the public demo as described in website/README.md. The standalone [source archive](https://brandprism.app/brandprism-preview.zip) includes the corresponding public metadata, thumbnails, original MP4s and posters. For the standalone build, unpack both [artwork part 1](https://brandprism.app/art-1.zip) and [artwork part 2](https://brandprism.app/art-2.zip) beside the source, preserving their directory structure.

Run these commands from the project root.

```sh
node website/preview/build.mjs
python3 -m http.server 4179 --bind 127.0.0.1 --directory build/brandprism-preview
```

To include the workspace in a fresh public gallery build, run `node website/preview/build.mjs --production` after the gallery export. This copies the fingerprinted scripts, styles and media, the Rails icon, social image and three archives into the public directory. The Worker serves the workspace shell at /library and leaves the homepage and its crawler rules intact.

Open [the local preview](http://127.0.0.1:4179/). The optional browser tests use Playwright and Chrome. In a repository with the JavaScript dependencies installed, run `BASE_URL=http://127.0.0.1:4179/ node website/preview/test-browser.mjs`. The preview Worker uses only the public build directory and the configuration in website/preview/wrangler.jsonc.
