const menu = document.getElementById('menu');
const header = document.querySelector('header');
function toggle(open) {
  header.classList.toggle('open', open);
  menu.setAttribute('aria-expanded', String(open));
  menu.textContent = open ? 'Close' : 'Menu';
}
menu.addEventListener('click', () => toggle(!header.classList.contains('open')));
header.addEventListener('click', event => { if (event.target.closest('a')) toggle(false); });
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && header.classList.contains('open')) {
    toggle(false);
    menu.focus();
  }
});
for (const block of document.querySelectorAll('pre')) {
  const code = block.querySelector('code');
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.textContent = 'Copy';
  copy.setAttribute('aria-live', 'polite');
  let feedback;
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code.textContent);
      copy.textContent = 'Copied';
    } catch {
      window.getSelection().selectAllChildren(code);
      copy.textContent = 'Selected';
    }
    clearTimeout(feedback);
    feedback = setTimeout(() => copy.textContent = 'Copy', 1800);
  });
  block.prepend(copy);
}
