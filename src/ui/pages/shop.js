import { api } from '../lib/api.js';
import { h, mount } from '../lib/dom.js';
import { CATEGORY_LABEL, fmtKES, sizeBadge, STATUS_LABEL } from '../lib/format.js';
import { errorState, renderChrome, skeletonGrid } from '../lib/layout.js';

const handle = decodeURIComponent(location.pathname.split('/').filter(Boolean).pop() ?? '');
const main = document.getElementById('main');
let filter = 'all';

function card(item) {
  const unavailable = item.status !== 'available';
  return h('a', { class: `card${unavailable ? ' card--out' : ''}`, href: `/i/${item.id}` },
    h('div', { class: 'card__media' },
      h('img', { src: item.imageUrl, alt: item.title, loading: 'lazy' }),
      unavailable ? h('span', { class: 'ribbon' }, STATUS_LABEL[item.status]) : h('span', { class: 'chip chip--float' }, 'Try on'),
    ),
    h('div', { class: 'card__body' },
      h('span', { class: 'tag' }, fmtKES(item.priceKES)),
      h('h3', {}, item.title),
      h('p', { class: 'muted' }, [sizeBadge(item), item.condition].filter(Boolean).join(' · ')),
    ),
  );
}

function render(shop, items) {
  const categories = [...new Set(items.map((i) => i.category))];
  const visible = items.filter((i) => filter === 'all' || i.category === filter);
  const available = items.filter((i) => i.status === 'available').length;
  document.title = `${shop.name} · Jaribu`;

  mount(main,
    h('section', { class: 'shophead' },
      h('p', { class: 'eyebrow' }, shop.city),
      h('h1', {}, shop.name),
      h('p', { class: 'muted' }, `${available} one-of-one piece${available === 1 ? '' : 's'} available · try any of them on`),
    ),
    categories.length > 1
      ? h('div', { class: 'filters', role: 'group', 'aria-label': 'Filter by category' },
          ['all', ...categories].map((c) =>
            h('button', { type: 'button', class: 'chip', 'aria-pressed': String(filter === c), onClick: () => { filter = c; render(shop, items); } }, c === 'all' ? 'All' : CATEGORY_LABEL[c]),
          ),
        )
      : null,
    visible.length ? h('div', { class: 'grid' }, visible.map(card)) : h('div', { class: 'state' }, h('p', {}, 'No pieces listed yet. Check back soon.')),
  );
}

renderChrome({ back: { href: '/', label: 'Home' } });
skeletonGrid(main);
api(`shops/${encodeURIComponent(handle)}`)
  .then(({ shop, items }) => render(shop, items))
  .catch((error) => errorState(main, error.status === 404 ? 'This shop does not exist.' : error.message));
