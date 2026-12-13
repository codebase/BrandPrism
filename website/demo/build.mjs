// After node website/build.mjs --public, run:
// BRANDPRISM_BIN=./photoprism node website/demo/build.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const demo = dirname(fileURLToPath(import.meta.url));
const root = resolve(demo, '../..');
const output = resolve(root, 'build/brandprism-public');
const assets = resolve(root, 'assets');
assert(process.env.BRANDPRISM_BIN, 'Set BRANDPRISM_BIN to the built Go executable');
const binary = resolve(process.env.BRANDPRISM_BIN);
assert(existsSync(binary), 'Build the Go executable first');
assert(existsSync(resolve(assets, 'static/build/assets.json')), 'Build the frontend first');
assert(existsSync(resolve(output, 'index.html')), 'Build the public website first');
for (const name of ['demo.html', 'demo.json', 'thumbs', 'static']) {
  assert(!existsSync(resolve(output, name)), 'Start with a clean public website build to avoid publishing stale demo assets');
}

const art = resolve(demo, 'art');
const files = readdirSync(art, { withFileTypes: true }).filter(entry =>
  entry.isFile() && /^[a-z0-9]+(?:[-_][a-z0-9]+)*\.(?:jpg|png|webp)$/.test(entry.name));
assert(files.length, 'No campaign images found in website/demo/art');
const port = process.env.PORT || '24569';
assert(/^\d{1,5}$/.test(port) && Number(port) > 0 && Number(port) <= 65535, 'Invalid demo port');
const work = mkdtempSync(resolve(tmpdir(), 'brandprism-demo-'));
const originals = resolve(work, 'originals');
const config = resolve(work, 'storage/config');

// Never inherit credentials, an originals path or a database DSN from a live installation.
const env = {
  PATH: process.env.PATH, HOME: work, TMPDIR: work, TZ: 'UTC',
  PHOTOPRISM_STORAGE_PATH: resolve(work, 'storage'),
  PHOTOPRISM_CONFIG_PATH: config,
  PHOTOPRISM_ORIGINALS_PATH: originals,
  PHOTOPRISM_IMPORT_PATH: resolve(work, 'import'),
  PHOTOPRISM_ASSETS_PATH: assets,
  PHOTOPRISM_DATABASE_DRIVER: 'sqlite',
  PHOTOPRISM_HTTP_HOST: '127.0.0.1',
  PHOTOPRISM_HTTP_PORT: port,
  PHOTOPRISM_SITE_URL: 'http://127.0.0.1:' + port + '/',
  PHOTOPRISM_AUTH_MODE: 'public',
  PHOTOPRISM_READONLY: 'true',
  PHOTOPRISM_DISABLE_TLS: 'true',
  PHOTOPRISM_DISABLE_WEBDAV: 'true',
  PHOTOPRISM_DISABLE_SETTINGS: 'true',
  PHOTOPRISM_DISABLE_PLACES: 'true',
  PHOTOPRISM_DISABLE_FACES: 'true',
  PHOTOPRISM_DISABLE_TENSORFLOW: 'true',
  PHOTOPRISM_DISABLE_CLASSIFICATION: 'true',
  PHOTOPRISM_DISABLE_BACKUPS: 'true'
};
const start = command => spawn(binary, [command], { cwd: work, env, stdio: ['ignore', 'pipe', 'pipe'] });
let child;
function stop() {
  if (child) child.kill('SIGTERM');
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

try {
  mkdirSync(originals);
  mkdirSync(config, { recursive: true });
  // Keep numbered campaign photos separate. PhotoPrism still links each WebP to its JPEG preview.
  writeFileSync(resolve(config, 'settings.yml'), 'Stack:\n  Name: false\n  UUID: false\n  Meta: false\n');
  for (const { name } of files) copyFileSync(resolve(art, name), resolve(originals, name));

  console.log('Indexing ' + files.length + ' campaign images in an isolated library.');
  child = start('index');
  child.stdout.pipe(process.stdout, { end: false });
  child.stderr.pipe(process.stderr, { end: false });
  const [status] = await once(child, 'exit');
  assert.equal(status, 0, 'Campaign indexing failed');

  child = start('start');
  let ready = false;
  const stopped = once(child, 'exit');
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', bytes => {
      if (bytes.toString().includes('listening on 127.0.0.1:' + port)) ready = true;
    });
    stream.pipe(process.stderr, { end: false });
  }
  const deadline = Date.now() + 60000;
  while (!ready) {
    assert(Date.now() < deadline && child.exitCode === null && !child.signalCode, 'Could not start the local campaign server');
    await delay(100);
  }
  try {
    await import('./export.mjs');
  } finally {
    stop();
    await stopped;
  }
} finally {
  stop();
  rmSync(work, { recursive: true, force: true });
}
