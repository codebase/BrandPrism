const query = document.getElementById('feature-search');
const statusFilter = document.getElementById('status');
const clear = document.getElementById('clear');
const summary = document.getElementById('summary');
const areas = Array.from(document.querySelectorAll('.feature'), section => ({
  section,
  count: section.querySelector('summary small'),
  entries: Array.from(section.querySelectorAll('li'), element => ({
    element, text: [section.querySelector('summary b').textContent, element.dataset.topic, element.textContent].join(' ').toLowerCase()
  }))
}));

function filter() {
  const words = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const status = statusFilter.value;
  let total = 0;
  let visible = 0;
  for (const {section, count, entries} of areas) {
    let matches = 0;
    for (const {element, text} of entries) {
      element.hidden = (status !== 'all' && element.dataset.state !== status) || !words.every(word => text.includes(word));
      if (!element.hidden) matches++;
    }
    section.hidden = !matches;
    section.open = matches > 0 && (words.length > 0 || status === 'verified');
    count.textContent = matches === 1 ? '1 item' : matches + ' items';
    if (matches) visible++;
    total += matches;
  }
  summary.textContent = total ? total.toLocaleString('en-US') + (total === 1 ? ' item' : ' items') + ' in ' + visible + (visible === 1 ? ' area' : ' areas') : 'No matching items. Clear the filters to see all areas.';
  clear.disabled = !query.value && status === 'all';
}
query.addEventListener('input', filter);
statusFilter.addEventListener('change', filter);
clear.addEventListener('click', () => {
  query.value = '';
  statusFilter.value = 'all';
  filter();
  query.focus();
});
filter();
