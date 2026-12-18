import { api } from '../lib/api.js';
import { productCard } from '../lib/cards.js';
import { h, mount } from '../lib/dom.js';
import { renderChrome } from '../lib/layout.js';
import { href } from '../lib/links.js';

const DEMO_SHOP = 'kona-thrift';

function render(items) {
  mount(
    document.getElementById('main'),
    h('section', { class: 'hero hero--compact' },
      h('h1', {}, 'Try thrift on before you buy.'),
      h('p', { class: 'lead' }, 'See it on you. Know it fits.'),
    ),
    h('section', { class: 'band band--tight' },
      h('div', { class: 'band__head' }, h('h2', {}, 'New in at Kona Thrift'), h('a', { class: 'more', href: href.shop(DEMO_SHOP) }, 'See all')),
      items.length ? h('div', { class: 'grid' }, items.slice(0, 8).map((item) => productCard(item))) : h('div', { class: 'grid' }, Array.from({ length: 4 }, () => h('div', { class: 'card card--skeleton' }))),
    ),
    h('section', { class: 'sellrow' },
      h('p', {}, h('strong', {}, 'Sell thrift?')),
      h('a', { class: 'btn btn--ghost btn--sm', href: href.studio() }, 'Open a free shop'),
    ),
  );
}

renderChrome();
render([]);
api(`shops/${DEMO_SHOP}`)
  .then(({ items }) => render(items.filter((i) => i.status === 'available')))
  .catch(() => render([]));
