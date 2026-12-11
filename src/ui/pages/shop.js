import { checkFit, OUTCOME_RANK } from '../../../shared/fit.js';
import { api } from '../lib/api.js';
import { h, mount } from '../lib/dom.js';
import { productCard } from '../lib/cards.js';
import { CATEGORY_LABEL } from '../lib/format.js';
import { announce, errorState, renderChrome, skeletonGrid } from '../lib/layout.js';
import { href, param } from '../lib/links.js';
import { createBodyForm, loadBody } from '../views/body.js';

const handle = param('h');
const main = document.getElementById('main');
const state = { shop: null, items: [], filter: 'all', fitsMe: false, body: loadBody() };

/** Fit is worked out here, on the phone: body measurements never leave it. */
const fitOf = (item) => (state.body ? checkFit(item, state.body) : null);

function visibleItems() {
  const { items, filter, fitsMe } = state;
  const inCategory = items.filter((i) => filter === 'all' || i.category === filter);
  if (!fitsMe) return inCategory;
  // Best fit first; pieces that won't fit go last rather than vanishing, so nothing looks broken.
  const rank = (i) => OUTCOME_RANK[fitOf(i).outcome] + (i.status === 'available' ? 0 : 10);
  return inCategory.map((item, n) => ({ item, n })).sort((a, b) => rank(a.item) - rank(b.item) || a.n - b.n).map(({ item }) => item);
}

function toggleFitsMe() {
  if (!state.body) return bodyForm.open();
  state.fitsMe = !state.fitsMe;
  render();
  if (state.fitsMe) {
    const count = state.items.filter((i) => i.status === 'available' && fitOf(i).outcome === 'likely').length;
    announce(`Sorted by fit. ${count} available piece${count === 1 ? ' is a' : 's are'} likely fit.`);
  } else {
    announce('Showing pieces in the shop\'s order.');
  }
}

function render() {
  const { shop, items, filter, fitsMe } = state;
  const categories = [...new Set(items.map((i) => i.category))];
  const visible = visibleItems();
  const available = items.filter((i) => i.status === 'available').length;
  document.title = `${shop.name} · Jaribu`;

  mount(main,
    h('section', { class: 'shophead' },
      h('p', { class: 'eyebrow' }, shop.city),
      h('h1', {}, shop.name),
      h('p', { class: 'muted' }, `${available} piece${available === 1 ? '' : 's'} available`),
    ),
    h('div', { class: 'filters', role: 'group', 'aria-label': 'Filter and sort' },
      h('button', { type: 'button', class: 'chip chip--fit', 'aria-pressed': String(fitsMe), onClick: toggleFitsMe }, state.body ? 'Fits me' : 'Fits me: add measurements'),
      categories.length > 1
        ? ['all', ...categories].map((c) =>
            h('button', { type: 'button', class: 'chip', 'aria-pressed': String(filter === c), onClick: () => { state.filter = c; render(); } }, c === 'all' ? 'All' : CATEGORY_LABEL[c]),
          )
        : null,
    ),
    h('h2', { class: 'visually-hidden' }, fitsMe ? 'Pieces, best fit first' : 'Pieces'),
    visible.length
      ? h('div', { class: 'grid' }, visible.map((item) => productCard(item, fitsMe ? fitOf(item) : null)))
      : h('div', { class: 'state' }, h('p', {}, 'Nothing here yet.')),
  );
}

const bodyForm = createBodyForm({
  onSave: (body) => {
    state.body = body;
    state.fitsMe = Boolean(body);
    render();
    announce(body ? 'Measurements saved. Pieces are sorted by fit.' : 'Measurements cleared.');
  },
});

renderChrome({ back: { href: href.home(), label: 'Home' } });
skeletonGrid(main);
(handle ? api(`shops/${encodeURIComponent(handle)}`) : Promise.reject(Object.assign(new Error('Not found'), { status: 404 })))
  .then(({ shop, items }) => {
    Object.assign(state, { shop, items });
    render();
  })
  .catch((error) => errorState(main, error.status === 404 ? 'This shop does not exist.' : error.message));
