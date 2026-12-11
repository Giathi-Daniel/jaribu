import { api } from '../lib/api.js';
import { productCard } from '../lib/cards.js';
import { h, icon, mount } from '../lib/dom.js';
import { renderChrome } from '../lib/layout.js';
import { href } from '../lib/links.js';

const DEMO_SHOP = 'kona-thrift';

const STEPS = [
  ['camera', 'See it on you', 'Upload a photo and the piece appears on you.'],
  ['ruler', 'Know the real size', 'Old labels lie. We go by the tape measure.'],
  ['tag', 'Check your fit', 'Your measurements, matched to the garment.'],
  ['whatsapp', 'Reserve on WhatsApp', 'One tap messages the seller.'],
];

function render(items) {
  mount(
    document.getElementById('main'),
    h('section', { class: 'hero hero--compact' },
      h('h1', {}, 'Try thrift on before you buy.'),
      h('p', { class: 'lead' }, 'Secondhand pieces are one-of-one with no returns. Jaribu shows each piece on you and tells you its real size, so you can reserve it with confidence.'),
    ),
    h('section', { class: 'band band--tight' },
      h('div', { class: 'band__head' }, h('h2', {}, 'New in at Kona Thrift'), h('a', { class: 'more', href: href.shop(DEMO_SHOP) }, 'See all')),
      items.length ? h('div', { class: 'grid' }, items.slice(0, 8).map(productCard)) : h('div', { class: 'grid' }, Array.from({ length: 4 }, () => h('div', { class: 'card card--skeleton' }))),
    ),
    h('section', { class: 'band band--tight', 'aria-labelledby': 'how' },
      h('h2', { id: 'how' }, 'How it works'),
      h('ol', { class: 'how' }, STEPS.map(([name, title, text]) =>
        h('li', {}, h('span', { class: 'how__icon', 'aria-hidden': 'true' }, icon(name, { size: 20, stroke: name === 'ruler' })), h('strong', {}, title), h('span', {}, text)))),
    ),
    h('section', { class: 'sellband' },
      h('div', {}, h('h2', {}, 'Sell thrift?'), h('p', {}, 'Open a free shop. Every listing gets try-on, a real-size check and WhatsApp reservations.')),
      h('a', { class: 'btn btn--primary', href: href.studio() }, 'Start selling'),
    ),
  );
}

renderChrome();
render([]);
api(`shops/${DEMO_SHOP}`)
  .then(({ items }) => render(items.filter((i) => i.status === 'available')))
  .catch(() => render([]));
