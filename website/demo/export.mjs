// Export a loopback PhotoPrism sample library. The Worker never connects to the live server.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addMasonryPreviews } from './masonry.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const output = resolve(root, 'build/brandprism-public');
const source = resolve(root, 'assets/static');
const port = process.env.PORT || '24569';
assert(/^\d{1,5}$/.test(port) && Number(port) > 0 && Number(port) <= 65535, 'Invalid sample port');
const site = new URL(process.env.SITE_URL || 'https://brandprism.app/');
assert(['https:', 'http:'].includes(site.protocol) && !site.username && !site.password);
const sizes = ['tile_224', 'tile_500', 'fit_720', 'fit_1280', 'fit_1920'];

// Only the committed campaign artwork can enter the demo. Never publish indexed captions,
// descriptions, locations, album names, paths, account records or original files.
const demoRoot = resolve(root, 'website/demo');
const titleFile = resolve(demoRoot, 'art.json');
const metadata = existsSync(titleFile) ? JSON.parse(readFileSync(titleFile)) : {};
assert(metadata && typeof metadata === 'object' && !Array.isArray(metadata), 'Expected a slug-to-metadata object in art.json');
const files = new Map();
if (existsSync(resolve(demoRoot, 'art'))) {
  for (const entry of readdirSync(resolve(demoRoot, 'art'), { withFileTypes: true })) {
    const slug = entry.name.match(/^([a-z0-9]+(?:[-_][a-z0-9]+)*)\.(?:jpg|png|webp)$/)?.[1];
    if (!entry.isFile() || !slug) continue;
    assert(!files.has(slug), 'Duplicate artwork slug: ' + slug);
    files.set(slug, resolve(demoRoot, 'art', entry.name));
  }
}
assert(files.size, 'No artwork was selected for the demo');
const order = Object.keys(metadata);
for (const name of order) {
  assert(files.has(name), 'Missing artwork referenced by art.json: ' + name);
}
assert.equal(order.length, files.size, 'Only artwork listed in art.json can enter the demo');

async function sample(path) {
  const response = await fetch('http://127.0.0.1:' + port + path, {
    redirect: 'error', signal: AbortSignal.timeout(30000)
  });
  assert(response.ok, 'Unexpected sample response ' + response.status + ' for ' + path);
  return response;
}

function write(name, data) {
  const file = resolve(output, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
}

const page = await (await sample('/library/browse')).text();
const boot = JSON.parse(page.match(/window\.__CONFIG__\s*=\s*(\{.*\});/)[1]);
assert(boot.public && boot.readonly && boot.authMode === 'public' && boot.mode === 'user',
  'Demo export requires an isolated public, read-only sample server');
const build = JSON.parse(readFileSync(resolve(source, 'build/assets.json')));
assert(boot.jsUri === '/static/build/' + build['app.js'] && boot.cssUri === '/static/build/' + build['app.css'],
  'Rebuild the app and restart the sample server before exporting');

// Use a positive list of client settings. PhotoPrism public mode normally returns an admin ACL.
const disabled = { disabled: true, originals: false, name: 'file' };
const config = {
  mode: 'user', flags: 'public readonly demo', name: 'BrandPrism', about: 'BrandPrism · PhotoPrism®',
  siteTitle: 'BrandPrism', siteName: 'BrandPrism', siteCaption: 'Sample library', appName: 'BrandPrism',
  siteUrl: site.origin + '/', siteDomain: site.hostname, edition: 'ce', version: 'demo',
  baseUri: '', frontendUri: '/library', apiUri: '/api/v1', contentUri: '/api/v1', videoUri: '/api/v1',
  storageNamespace: 'brandprism-demo', staticUri: '/static', appIcon: 'logo', appColor: '#fafaf9',
  cssUri: boot.cssUri, jsUri: boot.jsUri, defaultLocale: 'en', defaultTimezone: 'UTC',
  demo: true, staticDemo: true, public: true, readonly: true, authMode: 'public',
  previewToken: 'public', downloadToken: 'public', thumbLimit: 1920,
  acl: { photos: { access_library: true, view: true, search: true } },
  disable: { settings: true, restart: true, webdav: true, backups: true, places: true, faces: true, mcp: true },
  settings: {
    ui: { theme: 'default', language: 'en', timeZone: 'UTC', startPage: 'browse', scrollbar: true, zoom: true },
    features: { search: true },
    search: { batchSize: -1, listView: true, showTitles: true, showCaptions: true },
    download: disabled, albums: { download: disabled, order: {} },
    maps: {}, index: {}, import: {}, share: {}, stack: {}, templates: {}
  },
  count: Object.fromEntries(Object.keys(boot.count).map(key => [key, 0])),
  colors: boot.colors.map(({ Name, Example, Slug }) => ({ Name, Example, Slug })),
  thumbs: boot.thumbs.filter(t => sizes.includes(t.size)).map(({ size, w, h }) => ({ size, w, h })),
  usage: {}, ext: {}, years: [], cameras: [], lenses: [], countries: [], categories: [], albumCategories: []
};

const records = await (await sample('/api/v1/photos?count=1000&merged=true&q=quality%3A0')).json();
const photos = [];
const details = {};
const groups = new Set();
const collections = new Map();
let standalone = 0;
for (const name of order) {
  const path = files.get(name);
  const FileName = basename(path);
  const fallback = name.replaceAll(/[-_]/g, " ");
  const Title = metadata[name]?.title || fallback;
  const Caption = metadata[name]?.caption ?? '';
  const keywords = metadata[name]?.keywords || '';
  assert([Title, Caption, keywords].every(s => typeof s === 'string'));
  // Compare with PhotoPrism's content identifier in addition to checking the file name.
  const original = readFileSync(path);
  const Hash = createHash('sha1').update(original).digest('hex');
  const matches = file => file.Root === '/' && file.Name === FileName && file.Hash === Hash;
  const item = records.find(p => p.Files?.some(matches));
  assert(item && !item.Private && item.Type === 'image' && /^p[a-z0-9]{15}$/.test(item.UID),
    'Missing or changed campaign artwork: ' + FileName);
  const { UID, Portrait, Color, Resolution, Quality, TakenAt, CreatedAt, UpdatedAt } = item;
  const full = await (await sample('/api/v1/photos/' + UID)).json();
  const input = full.Files.find(matches);
  assert(input && full.UID === UID && !full.Private && !details[UID] &&
    full.Files.filter(f => f.Root === '/' && f.MediaType === 'image').length === 1,
    'Check for stacked or private artwork: ' + FileName);
  // PhotoPrism can index WebP through a generated JPEG sidecar. Only take color
  // analysis from the derivative. Keep the verified original hash for every preview.
  const preview = input.Primary ? input : full.Files.find(f =>
    f.Primary && f.Root === 'sidecar' && f.Name === FileName + '.jpg');
  assert(preview, 'Missing matching artwork preview: ' + FileName);
  const { UID: FileUID, Width, Height, AspectRatio, FileType, Codec, Mime, Orientation } = input;
  const { MainColor, Colors, Luminance, Diff, Chroma } = preview;
  assert(['image/png', 'image/jpeg', 'image/webp'].includes(Mime));
  const file = {
    UID: FileUID, PhotoUID: UID, Name: FileName, Root: '/', Hash, Size: original.length, Primary: true,
    Codec, FileType, MediaType: 'image', Mime, Width, Height, Orientation,
    AspectRatio, MainColor, Colors, Luminance, Diff, Chroma, CreatedAt, UpdatedAt, Markers: []
  };
  const photo = {
    UID, Name: name, Type: 'image', Title, Caption, Path: '', OriginalName: '', Private: false, Favorite: false,
    Color, Quality, Resolution, TakenAt, TakenAtLocal: TakenAt, TimeZone: 'UTC', CreatedAt, UpdatedAt,
    Year: -1, Month: -1, Day: -1, Country: 'zz', Lat: 0, Lng: 0, Stack: 0, Files: [file]
  };
  // Keep every variant available to the Worker. The first artwork in a group is its cover.
  const group = metadata[name]?.group;
  if (group !== undefined) {
    assert(typeof group === 'string' && group.trim(), 'Invalid group for ' + name);
    photo.Group = group;
    const collection = metadata[name].collection;
    if (collection) {
      assert(typeof collection === 'string' && collection.trim() && collection.length <= 64);
      assert(!collections.has(group) || collections.get(group) === collection, 'Mixed collection for ' + group);
      collections.set(group, collection);
      photo.Collection = collection;
    }
    groups.add(group);
  } else {
    standalone++;
  }
  photos.push({ ...photo, ID: item.ID, Hash, FileName, FileUID, Width, Height, Portrait, Merged: false, FileRoot: '/' });
  details[UID] = {
    ...photo, ID: full.ID, Details: { PhotoID: full.ID, Keywords: keywords || [name, MainColor, Title].join(', ') },
    Albums: [], Labels: []
  };
}
config.count.all = config.count.photos = groups.size + standalone;
config.count.files = photos.length;
config.collections = [...new Set(collections.values())];

// Keep the English gallery and its dependencies, excluding MapLibre, video, PDF and source maps.
const staticFiles = ['js/browser-check.js', 'icons/logo.svg', 'img/404.jpg', 'img/avatar/tile_50.jpg'];
for (const entry of readdirSync(resolve(source, 'build'), { recursive: true })) {
  if (/^(?:chunk\/)?(?:app|map|helpers|clipboard|rolldown-runtime|en-json|materialdesignicons-webfont)\.[\w-]+\.(?:js|css|woff2)$/.test(entry)) {
    staticFiles.push('build/' + entry);
  }
}
for (const file of staticFiles) {
  const bytes = readFileSync(resolve(source, file));
  const data = /\.(js|css)$/.test(file)
    ? bytes.toString().replace(/\n(?:\/\/#|\/\*#) sourceMappingURL=[^\n]*/g, '')
    : bytes;
  write('static/' + file, data);
}

for (const { Hash } of photos) {
  for (const size of sizes) {
    const response = await sample('/api/v1/t/' + Hash + '/public/' + size);
    assert.equal(response.headers.get('content-type'), 'image/jpeg');
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(bytes.readUInt16BE(0), 0xffd8);
    write('thumbs/' + Hash + '/' + size + '.jpg', bytes);
  }
}

addMasonryPreviews(output, { config, photos, sizes });

// Retain the Go application's splash, mount points and loader. Strip instance-specific metadata.
const shell = page.match(/<div id="app">[\s\S]*?<\/body>/)[0]
  .replace(/<div id="splash-info"[\s\S]*?<\/script>/, '')
  .replace(/<div class="splash-logo">[\s\S]*?<\/div>/, '<div class="splash-logo"><img src="/static/icons/logo.svg" alt="BrandPrism"></div>');
const html = `<!doctype html>
<html lang="en" dir="auto" class="loading" data-color-mode="light" data-light-theme="light" data-dark-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>BrandPrism · Brand Library</title>
<meta name="robots" content="noindex">
<link rel="icon" href="/static/icons/logo.svg">
<link rel="stylesheet" href="${config.cssUri}">
<script>window.__CONFIG__ = ${JSON.stringify(config).replaceAll('<', '\\u003c')};</script>
</head>
<body class="public readonly demo nojs">
${shell}
</html>`;
const data = JSON.stringify({ config, photos, details, sizes });
assert(!/127\.0\.0\.1|localhost|\/Users\/|InstanceID|CameraSerial|access_token|session_id/.test(data + html));
write('demo.html', html);
write('demo.json', data);
console.log('Exported ' + photos.length + ' campaign images, ' + sizes.length + ' sizes, ' + staticFiles.length + ' static files.');
