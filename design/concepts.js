const designs = {
  glass: {
    name: 'Glass',
    title: 'Your brand,<br>in focus.',
    description: 'Find the right photo, video or design by color, format and keyword. Keep the originals on your own server.'
  },
  layers: {
    name: 'Layers',
    title: 'One library.<br>Every angle.',
    description: 'Search across campaign photos, video and artwork in one self-hosted library built on PhotoPrism.'
  },
  studio: {
    name: 'Studio',
    title: 'A home for<br><em>your work.</em>',
    description: 'From first selects to final artwork, bring your studio’s creative archive together on your own server.'
  },
  drift: {
    name: 'Drift',
    title: 'Find the shot.',
    description: 'You remember the orange jacket. BrandPrism helps you find the frame by color, keyword or format.'
  },
  spectrum: {name: 'Spectrum'},
  index: {
    name: 'Index',
    title: 'The campaign<br>archive.',
    description: 'Keep product shots, portraits and details together. Browse every angle in a library you host yourself.'
  }
};
const el = selector => document.querySelector(selector);
const params = new URLSearchParams(location.search);
const choice = params.get('theme');
const theme = Object.hasOwn(designs, choice) ? choice : document.body.className;
const social = params.has('social');
const design = designs[theme];

document.body.className = theme;
document.title = 'BrandPrism · ' + design.name;
el('meta[property="og:image"]').content = theme + '-og.jpg';

Object.entries(designs).forEach(([id, option], index) => {
  const link = document.createElement('a');
  const letter = String.fromCharCode(65 + index);
  link.href = '?theme=' + id;
  link.setAttribute('aria-label', letter + ' · ' + option.name);
  link.title = option.name;
  link.textContent = letter;
  const label = document.createElement('span');
  label.textContent = ' · ' + option.name;
  link.append(label);
  if (theme === id) link.setAttribute('aria-current', 'page');
  el('.switch').append(link);
});

if (design.title) {
  el('h1').innerHTML = design.title;
  el('.copy p').textContent = design.description;
}
if (theme === 'index') {
  el('.art').replaceWith(el('#campaign').content.cloneNode(true));
  setupCampaign();
} else {
  el('.art').src = theme + '.png';
}
if (theme === 'drift' && !social) {
  el('.hero').append(el('#drift-tag').content.cloneNode(true));
}
if (social) {
  document.body.classList.add('social');
  el('small').textContent = 'Built on PhotoPrism';
  el('h1').textContent = 'BrandPrism';
  el('.copy p').textContent = 'Digital asset management';
}

function setupCampaign() {
  const gallery = el('.campaign');
  const photos = [
    ['pace', 'Portrait', 'A runner in a yellow jacket and mirrored sunglasses'],
    ['index', 'Product', 'A silver running shoe with yellow trim'],
    ['track', 'Detail', 'Close-up of the mesh and laces']
  ];
  const buttons = photos.map(([id, name, alt], index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.id = id;
    button.setAttribute('aria-label', 'Show ' + name.toLowerCase());
    const image = new Image();
    image.src = id + '.png';
    image.alt = alt;
    const badge = document.createElement('span');
    badge.textContent = '0' + (index + 1);
    button.append(image, badge);
    button.disabled = social;
    button.addEventListener('click', () => select(index));
    return button;
  });
  let current = 0;
  function select(index) {
    current = (index + photos.length) % photos.length;
    const focused = document.activeElement;
    buttons.forEach((button,i) => button.setAttribute('aria-pressed', i === current));
    gallery.replaceChildren(...buttons.slice(current), ...buttons.slice(0,current));
    if (buttons.includes(focused)) focused.focus({preventScroll:true});
    el('.selection').textContent = photos[current][1] + ' · 0' + (current + 1) + '/03';
  }
  const [previous, next] = document.querySelectorAll('.campaign-bar button');
  previous.addEventListener('click', () => select(current - 1));
  next.addEventListener('click', () => select(current + 1));
  select(0);
}
