import { api } from '../lib/api.js';
import { h, mount } from '../lib/dom.js';
import { productCard } from '../lib/cards.js';
import { CATEGORY_LABEL } from '../lib/format.js';
import { errorState, renderChrome, skeletonGrid } from '../lib/layout.js';
import { href, param } from '../lib/links.js';

const handle = param('h');
const main = document.getElementById('main');
let filter = 'all';

function render(shop, items) {
  const categories = [...new Set(items.map((i) => i.category))];
  const visible = items.filter((i) => filter === 'all' || i.category === filter);
  const available = items.filter((i) => i.status === 'available').length;
  document.title = `${shop.name} · Jaribu`;

  mount(main,
    h('section', { class: 'shophead' },
      h('p', { class: 'eyebrow' }, shop.city),
      h('h1', {}, shop.name),
      h('p', { class: 'muted' }, `${available} piece${available === 1 ? '' : 's'} available`),
    ),
    categories.length > 1
      ? h('div', { class: 'filters', role: 'group', 'aria-label': 'Filter by category' },
          ['all', ...categories].map((c) =>
            h('button', { type: 'button', class: 'chip', 'aria-pressed': String(filter === c), onClick: () => { filter = c; render(shop, items); } }, c === 'all' ? 'All' : CATEGORY_LABEL[c]),
          ),
        )
      : null,
    h('h2', { class: 'visually-hidden' }, 'Pieces'),
    visible.length ? h('div', { class: 'grid' }, visible.map(productCard)) : h('div', { class: 'state' }, h('p', {}, 'Nothing here yet.')),
  );
}

renderChrome({ back: { href: href.home(), label: 'Home' } });
skeletonGrid(main);
(handle ? api(`shops/${encodeURIComponent(handle)}`) : Promise.reject(Object.assign(new Error('Not found'), { status: 404 })))
  .then(({ shop, items }) => render(shop, items))
  .catch((error) => errorState(main, error.status === 404 ? 'This shop does not exist.' : error.message));
