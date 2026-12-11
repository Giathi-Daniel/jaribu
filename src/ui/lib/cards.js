import { h } from './dom.js';
import { href } from './links.js';
import { fmtKES, sizeBadge, STATUS_LABEL } from './format.js';

const FIT_TONE = { likely: 'good', snug: 'warn', roomy: 'warn', unlikely: 'bad' };

/** Product card shared by the home page and shop pages. `fit` comes from checkFit, when the shopper has measurements. */
export function productCard(item, fit = null) {
  const showFit = fit && fit.outcome !== 'unknown';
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
      showFit ? h('span', { class: `fitchip fitchip--${FIT_TONE[fit.outcome]}` }, fit.label) : null,
    ),
  );
}
