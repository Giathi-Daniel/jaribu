import { api } from '../lib/api.js';
import { h, icon, mount } from '../lib/dom.js';
import { fmtKES, sizeBadge } from '../lib/format.js';
import { renderChrome } from '../lib/layout.js';

const DEMO_SHOP = 'kona-thrift';

const steps = [
  ['Seller lists a piece', 'A photo, a price and two flat measurements. Jaribu gives them a link for TikTok, Instagram or WhatsApp.'],
  ['You see it on you', 'Upload one photo. The piece appears on you in under a minute, labelled as an AI preview.'],
  ['You know it fits', 'Your measurements stay on your phone. Jaribu compares them with the real garment, not the label.'],
  ['You reserve on WhatsApp', 'One tap sends the seller a message with the piece and price filled in.'],
];

function hangTag(item, i) {
  return h('a', { class: `hero__tag hero__tag--${i}`, href: `/i/${item.id}` },
    h('img', { src: item.imageUrl, alt: item.title, loading: i > 1 ? 'lazy' : 'eager' }),
    h('span', { class: 'tag' }, fmtKES(item.priceKES)),
    h('span', { class: 'hero__size' }, sizeBadge(item)),
  );
}

function render(items) {
  mount(
    document.getElementById('main'),
    h('section', { class: 'hero' },
      h('div', { class: 'hero__copy' },
        h('p', { class: 'eyebrow' }, 'For thrift and mitumba'),
        h('h1', {}, 'Try it on before you buy it.'),
        h('p', { class: 'lead' }, 'Every thrift piece is one-of-one and there are no returns. Jaribu shows the piece on you, tells you its real size, then you reserve it on WhatsApp.'),
        h('div', { class: 'actions' },
          h('a', { class: 'btn btn--primary', href: `/s/${DEMO_SHOP}` }, 'Browse the demo shop'),
          h('a', { class: 'btn btn--ghost', href: '#sellers' }, 'For sellers'),
        ),
      ),
      h('div', { class: 'hero__tags', 'aria-label': 'Pieces from the demo shop' }, items.slice(0, 3).map(hangTag)),
    ),

    h('section', { class: 'band' },
      h('h2', {}, 'From link to WhatsApp in four steps'),
      h('ol', { class: 'steps' }, steps.map(([title, body], i) => h('li', {}, h('span', { class: 'steps__n' }, String(i + 1)), h('h3', {}, title), h('p', {}, body)))),
    ),

    h('section', { class: 'band band--ink', id: 'sellers' },
      h('div', { class: 'split' },
        h('div', {},
          h('h2', {}, 'Fewer “will it fit me?” DMs'),
          h('p', { class: 'lead' }, 'Labels on secondhand stock come from different countries and decades. Jaribu reads the tape measure instead and tells buyers when a label runs small or large.'),
        ),
        h('ul', { class: 'checks' },
          h('li', {}, icon('ruler', { stroke: true }), 'Real size from two flat measurements'),
          h('li', {}, icon('camera', { size: 20 }), 'Try-on built into every listing link'),
          h('li', {}, icon('whatsapp'), 'Buyers arrive on WhatsApp ready to pay'),
          h('li', {}, icon('lock'), 'Buyer photos are never stored'),
        ),
      ),
    ),
  );
}

renderChrome();
render([]);
api(`shops/${DEMO_SHOP}`)
  .then(({ items }) => render(items.filter((i) => i.status === 'available')))
  .catch(() => {
    /* the hero still works without the demo pieces */
  });
