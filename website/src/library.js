const samples = [
  ['pace', 'In motion', 'portrait, runner, yellow jacket, sunglasses, sport', 'yellow', 'green'],
  ['drift', 'Alpine ridge', 'mountain range, dusk, hiker, orange jacket', 'blue', 'orange'],
  ['studio', 'Studio selects', 'calla lily, flower, architecture, prints', 'orange', 'blue'],
  ['glass', 'Refraction', 'prism, glass, crystal, lavender, light', 'purple', 'white'],
  ['layers', 'Dusk collection', 'landscape, flower, desert, mountains, slides', 'purple', 'blue', 'orange'],
  ['index', 'Velocity', 'silver, running shoe, sport, product', 'gray', 'white', 'yellow'],
  ['spectrum', 'Spectrum', 'brand, rainbow, library, dividers, glass', 'pink','orange','yellow','blue','green','purple'],
  ['track', 'Material study', 'shoe, mesh, laces, detail, sport', 'yellow', 'gray', 'green']
].map(([id, title, tags, ...colors]) => ({ id, title, tags, colors }));
const colors = {pink:'#f43b78',orange:'#ff7823',yellow:'#ffd322',green:'#35bc67',blue:'#1280fc',purple:'#9550eb',gray:'#96969c',white:'#fff'};
const byId = id => document.getElementById(id);
const input = byId('search');
const modal = byId('viewer');
let selected = 'all';

function preview(asset) {
  const image = byId('photo');
  image.onload = () => {
    byId('metadata').textContent = ['WebP', image.naturalWidth+' × '+image.naturalHeight, ...asset.colors].join(' · ');
  };
  byId('metadata').textContent = '';
  image.alt = asset.tags;
  image.src = 'media/' + asset.id + '.webp';
  byId('photo-title').textContent = asset.title;
  byId('download').href = image.src;
  byId('download').download = 'brandprism-' + asset.id + '.webp';
  modal.showModal();
}

for (const [name, hex] of Object.entries({all: '', ...colors})) {
  const button = document.createElement('button');
  button.dataset.color = name;
  button.title = name === 'all' ? 'All colors' : name[0].toUpperCase() + name.slice(1);
  button.setAttribute('aria-label', button.title);
  if (hex) button.style.setProperty('--color', hex);
  else button.textContent = 'All';
  button.addEventListener('click', () => {
    selected = selected === name ? 'all' : name;
    filter();
  });
  byId('swatches').append(button);
}

for (const asset of samples) {
  const card = document.createElement('button');
  const image = new Image();
  image.alt = '';
  image.loading = 'lazy';
  image.src = 'media/' + asset.id + '.webp';
  const label = document.createElement('span');
  label.textContent = asset.title;
  card.append(image, label);
  card.addEventListener('click', () => preview(asset));
  asset.card = card;
  byId('cards').append(card);
}

function filter() {
  const words = input.value.trim().toLowerCase().split(/\s+/);
  let count = 0;
  for (const asset of samples) {
    const text = [asset.title, asset.tags, ...asset.colors].join(' ').toLowerCase();
    asset.card.hidden = !(selected === 'all' || asset.colors.includes(selected)) || !words.every(word => text.includes(word));
    if (!asset.card.hidden) count++;
  }
  for (const button of byId('swatches').children) {
    button.setAttribute('aria-pressed', button.dataset.color === selected);
  }
  byId('count').textContent = count + (count === 1 ? ' asset' : ' assets') + (selected === 'all' ? '' : ' · ' + selected);
  byId('empty').hidden = count !== 0;
  byId('reset').disabled = selected === 'all' && !input.value;
}

input.addEventListener('input', filter);
byId('reset').addEventListener('click', () => {
  selected = 'all';
  input.value = '';
  filter();
  input.focus();
});
byId('close').addEventListener('click', () => modal.close());
modal.addEventListener('click', event => {
  if (event.target === modal) modal.close();
});
filter();
