import { readFileSync as read, writeFileSync as write, mkdirSync, copyFileSync as copy, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(root, 'build/brandprism-site');
const base = process.env.SITE_URL ? new URL(process.env.SITE_URL) : null;
if (base) {
  assert(['https:', 'http:'].includes(base.protocol) && !base.username && !base.password);
  if (!base.pathname.endsWith('/')) base.pathname += '/';
}
const html = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const source = file => read(resolve(root, 'website/src', file), 'utf8');
const asset = (src, dest) => copy(resolve(root, src), resolve(output, dest));
const media = ['pace', 'drift', 'studio', 'glass', 'layers', 'index', 'spectrum', 'track'];
mkdirSync(resolve(output, 'media'), { recursive: true });
for (const name of media) asset('website/media/'+name+'.webp', 'media/'+name+'.webp');
for (const name of ['library.jpg', 'spectrum-og.jpg']) asset('design/'+name, 'media/'+name);
asset('assets/static/icons/logo.svg', 'media/logo.svg');
asset('LICENSE', 'LICENSE.txt');
for (const file of ['styles.css', 'library.js', 'nav.js', 'roadmap.js']) asset('website/src/'+file, file);

// Only checklist entries and headings are published. Markdown evidence links stay in the private repository.
const areas = [];
for (const name of ['library', 'workflows', 'platform']) {
  const file = resolve(root, 'docs/brandprism/'+name+'.md');
  let current, topic;
  for (const line of read(file, 'utf8').split(/\r?\n/)) {
    const heading = line.match(/^## (\d+)\. (.+)$/);
    if (heading) {
      assert.equal(+heading[1], areas.length+1, 'Check numbering in '+name);
      current = { number: +heading[1], title: heading[2], items: [] };
      topic = '';
      areas.push(current);
    } else if (line.startsWith('### ')) {
      topic = line.slice(4);
    } else if (line.startsWith('- [')) {
      const item = line.match(/^- \[([ x])\] (.+)$/);
      assert(item && current, 'Invalid checklist entry in '+name+' '+line);
      const state = item[1] === 'x' ? 'verified' : 'open';
      let evidence = false;
      const text = item[2].replace(/\[([^\]]+)\]\((\.\.\/\.\.\/[\w./-]+)\)/g, (_, title, path) => {
        assert(existsSync(resolve(dirname(file), path)), 'Missing evidence '+path);
        evidence = true;
        return title;
      }).replaceAll('**', '');
      assert(state === 'open' || evidence, 'Link evidence before marking complete: '+line);
      current.items.push({ text, state, topic });
    }
  }
}
assert.equal(areas.length, 38);
const sections = areas.map(({number, title, items}) => {
  assert(items.length, 'Missing items for '+title);
  const entries = items.map(({state, topic, text}) =>
    '<li data-state="'+state+'" data-topic="'+html(topic)+'"><span>'+ (state==='verified'?'Verified':'Open') +'</span><div>'+html(text)+'</div></li>'
  ).join('\n');
  return '<details class="feature" id="area-'+number+'"><summary><span>'+String(number).padStart(2,'0')+'</span><b>'+html(title)+'</b><small>'+items.length+' items</small></summary><ul>'+entries+'</ul></details>';
}).join('\n');

for (const [name, title, description] of [
  ['index','BrandPrism · Find it in color','A self-hosted digital asset library for creative teams. Try color and keyword search on a sample campaign.'],
  ['roadmap','Roadmap · BrandPrism','Browse 38 feature areas and see which capabilities have been verified in the developer preview.'],
  ['start','Get started · BrandPrism','Build BrandPrism with Docker Compose and try a local sample library.']
]) {
  const content = source(name+'.html').replace('{{SECTIONS}}', () => sections);
  const page = source('layout.html')
    .replaceAll('{{TITLE}}', html(title)).replaceAll('{{DESCRIPTION}}', html(description))
    .replaceAll('{{BASE}}', base ? html(new URL('.', base).href) : '')
    .replace('{{CONTENT}}', () => content);
  assert(!page.includes('{{'), 'Missing template variable');
  write(resolve(output, name+'.html'), page);
}
for (const file of ['index.html','roadmap.html','start.html']) {
  for (const [,ref] of read(resolve(output, file),'utf8').matchAll(/(?:src|href)="([^"]+)"/g)) {
    const local = ref.split('#')[0];
    if (local && !local.startsWith('http')) assert(existsSync(resolve(output,local)), 'Broken link '+ref);
  }
}
const all = areas.flatMap(area=>area.items);
console.log('Built '+output+' with '+areas.length+' areas, '+all.length+' checklist entries and '+all.filter(item=>item.state==='verified').length+' verified items.');
