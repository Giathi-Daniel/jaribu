import { h } from './dom.js';
import { href } from './links.js';
import { fmtKES, sizeBadge, STATUS_LABEL } from './format.js';

/** Product card shared by the home page and shop pages. */
export function productCard(item) {
  const unavailable = item.status !== 'available';
  return h('a', { class: `card${unavailable ? ' card--out' : ''}`, href: href.item(item.id) },
    h('div', { class: 'card__media' },
      h('img', { src: item.imageUrl, alt: item.title, loading: 'lazy' }),
      unavailable ? h('span', { class: 'ribbon' }, STATUS_LABEL[item.status]) : h('span', { class: 'chip chip--float', 'aria-hidden': 'true' }, 'Try on'),
    ),
    h('div', { class: 'card__body' },
      h('h3', {}, item.title),
      h('span', { class: 'card__price' }, fmtKES(item.priceKES)),
      h('p', { class: 'muted' }, sizeBadge(item)),
    ),
  );
}
