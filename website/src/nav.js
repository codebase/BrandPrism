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
if (navigator.clipboard) {
  for (const block of document.querySelectorAll('pre')) {
    const copy = document.createElement('button');
    copy.textContent = 'Copy';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(block.querySelector('code').textContent);
        copy.textContent = 'Copied';
      } catch {
        const selection = window.getSelection();
        selection.selectAllChildren(block.querySelector('code'));
        copy.textContent = 'Selected';
      }
      setTimeout(() => copy.textContent = 'Copy', 1800);
    });
    block.prepend(copy);
  }
}
