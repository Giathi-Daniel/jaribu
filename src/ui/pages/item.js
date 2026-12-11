import { checkFit, OUTCOME_RANK } from '../../../shared/fit.js';
import { api } from '../lib/api.js';
import { h, icon, mount } from '../lib/dom.js';
import { CATEGORY_LABEL, fmtKES, MEASUREMENT_LABEL, sizeBadge, STATUS_LABEL } from '../lib/format.js';
import { announce, errorState, renderChrome } from '../lib/layout.js';
import { href, param } from '../lib/links.js';
import { followTryOn } from '../lib/tryon-client.js';
import { createBodyForm, loadBody } from '../views/body.js';
import { createTryOn } from '../views/tryon.js';

const id = param('id');
const main = document.getElementById('main');
const state = {
  item: null,
  shop: null,
  shopItems: [],
  body: loadBody(),
  result: null, // latest try-on: { url, demo, id, token, items }
  view: 'piece',
  layering: null,
  lookError: null,
  reserving: false,
  error: null,
};

const MAX_LOOK = 3;
/** What goes with what, for "complete the look". */
const COMPLEMENTS = {
  top: ['trousers', 'skirt', 'jacket'],
  jacket: ['top', 'dress', 'trousers', 'skirt'],
  dress: ['jacket'],
  trousers: ['top', 'jacket'],
  skirt: ['top', 'jacket'],
};

const TONE = { likely: 'good', snug: 'warn', roomy: 'warn', unlikely: 'bad', unknown: 'neutral' };
const STRETCH_TEXT = { some: 'A little stretch', high: 'Very stretchy' };
const ADJUST_TEXT = { wrap: 'Wrap tie', elastic: 'Elastic waist', drawstring: 'Drawstring', belt: 'Belt or ties' };

const byId = (pieceId) => (pieceId === state.item.id ? state.item : state.shopItems.find((i) => i.id === pieceId));
const lookItems = () => (state.result?.items ?? [state.item.id]).map(byId).filter(Boolean);

function suggestions() {
  const look = lookItems();
  if (!state.result?.id || look.length >= MAX_LOOK) return [];
  const inLook = new Set(look.map((i) => i.id));
  const usedCategories = new Set(look.map((i) => i.category));
  // A suggestion must go with every piece already in the look (tee + jacket → trousers or skirt, not a dress).
  const wanted = look.map((i) => new Set(COMPLEMENTS[i.category] ?? [])).reduce((acc, set) => new Set([...acc].filter((c) => set.has(c))));
  return state.shopItems.filter((i) => !inLook.has(i.id) && i.status === 'available' && wanted.has(i.category) && !usedCategories.has(i.category)).slice(0, 6);
}

/** Same kind of piece from this shop that fits the shopper better. Worked out on the phone. */
function betterFits(fit) {
  if (!state.body || !fit || fit.outcome === 'likely' || fit.outcome === 'unknown') return [];
  return state.shopItems
    .filter((i) => i.status === 'available' && i.category === state.item.category)
    .map((i) => ({ piece: i, fit: checkFit(i, state.body) }))
    .filter((x) => OUTCOME_RANK[x.fit.outcome] < OUTCOME_RANK[fit.outcome])
    .sort((a, b) => OUTCOME_RANK[a.fit.outcome] - OUTCOME_RANK[b.fit.outcome])
    .slice(0, 3);
}

// ---------------------------------------------------------------- media

function fitNow() {
  const fit = state.body ? checkFit(state.item, state.body) : null;
  return fit && fit.outcome !== 'unknown' ? fit : null;
}

function views() {
  const { item, result } = state;
  return [
    { key: 'piece', label: 'The piece', url: item.imageUrl, alt: item.title },
    item.modelImageUrl && { key: 'model', label: 'On model', url: item.modelImageUrl, alt: `AI model shot of ${item.title}`, badge: 'AI model shot' },
    result && {
      key: 'you',
      label: lookItems().length > 1 ? 'Your look' : 'On you',
      url: result.url,
      alt: `AI preview of you wearing ${lookItems().map((i) => i.title).join(' and ')}`,
      badge: result.demo ? 'Demo mode · garment shown' : 'AI-generated preview',
    },
  ].filter(Boolean);
}

function media() {
  const all = views();
  const current = all.find((v) => v.key === state.view) ?? all[0];
  return h('figure', { class: 'media', id: 'media', tabindex: '-1' },
    h('img', { src: current.url, alt: current.alt }),
    current.badge ? h('figcaption', { class: 'badge-ai' }, current.badge) : null,
    current.key === 'you' && fitNow() ? h('p', { class: `badge-fit fitchip fitchip--${TONE[fitNow().outcome]}` }, `Fit: ${fitNow().label}`) : null,
    all.length > 1
      ? h('div', { class: 'toggle', role: 'group', 'aria-label': 'Photo view' },
          all.map((v) => h('button', { type: 'button', 'aria-pressed': String(v.key === current.key), onClick: () => { state.view = v.key; render(); } }, v.label)),
        )
      : null,
  );
}

// ---------------------------------------------------------------- panels

function sizeCard() {
  const { item } = state;
  const measurements = Object.entries(MEASUREMENT_LABEL).filter(([k]) => item[k]);
  const fabric = [
    item.material ? ['Material', item.material] : null,
    ['Stretch', STRETCH_TEXT[item.stretch] ?? 'None'],
    ADJUST_TEXT[item.adjustable] ? ['Adjustable', ADJUST_TEXT[item.adjustable]] : null,
  ].filter(Boolean);
  return h('section', { class: 'panel' },
    h('h2', {}, icon('ruler', { stroke: true }), 'Size'),
    h('p', { class: `size-note${item.size?.drift ? ' size-note--warn' : ''}` }, item.size.note),
    h('p', { class: 'hint' }, 'One of one. Measured flat by the seller.'),
    h('dl', { class: 'measures' },
      measurements.map(([k, label]) => h('div', {}, h('dt', {}, label), h('dd', {}, `${item[k]} cm`))),
      fabric.map(([label, value]) => h('div', {}, h('dt', {}, label), h('dd', {}, value))),
    ),
  );
}

function fitCard() {
  const { item, body } = state;
  const fit = body ? checkFit(item, body) : null;
  return h('section', { class: 'panel' },
    h('h2', {}, 'Your fit'),
    fit && fit.outcome !== 'unknown'
      ? [
          h('div', { class: `verdict verdict--${TONE[fit.outcome]}` }, h('strong', {}, fit.label)),
          h('p', {}, fit.details),
          fit.missing.length ? h('p', { class: 'muted' }, `Not compared: ${fit.missing.join(', ')}.`) : null,
          fit.length ? h('p', { class: 'muted' }, `Length (approximate): ${fit.length}`) : null,
          alternatives(fit),
          h('button', { type: 'button', class: 'linkish', onClick: () => bodyForm.open() }, 'Edit measurements'),
        ]
      : [
          h('p', { class: 'muted' }, 'Add your measurements once to see if pieces will fit. They stay on your phone.'),
          h('button', { type: 'button', class: 'btn btn--ghost btn--block', onClick: () => bodyForm.open() }, 'Add my measurements'),
        ],
  );
}

function alternatives(fit) {
  const options = betterFits(fit);
  if (!options.length) return null;
  return h('div', { class: 'alts' },
    h('h3', {}, state.result ? 'Looks good. These fit you better' : 'These fit you better'),
    h('div', { class: 'rail', role: 'list' },
      options.map(({ piece, fit: f }) =>
        h('a', { class: 'rail__item', role: 'listitem', href: href.item(piece.id) },
          h('img', { src: piece.imageUrl, alt: '' }),
          h('span', { class: 'rail__title' }, piece.title),
          h('span', { class: 'muted' }, fmtKES(piece.priceKES)),
          h('span', { class: `fitchip fitchip--${TONE[f.outcome]}` }, f.label),
        ),
      ),
    ),
  );
}

function lookCard() {
  const look = lookItems();
  const options = suggestions();
  if (!state.result?.id || (look.length < 2 && !options.length)) return null;
  return h('section', { class: 'panel', 'aria-labelledby': 'look-title' },
    h('h2', { id: 'look-title' }, 'Complete the look'),
    look.length > 1
      ? h('ul', { class: 'look' }, look.map((i) => h('li', {}, h('img', { src: i.imageUrl, alt: '' }), h('span', {}, i.title), h('strong', {}, fmtKES(i.priceKES)))))
      : h('p', { class: 'hint' }, `Add a piece from ${state.shop.name} on top of your try-on.`),
    state.lookError ? h('p', { class: 'alert', role: 'alert' }, state.lookError) : null,
    options.length
      ? h('div', { class: 'rail', role: 'list' },
          options.map((piece) =>
            h('div', { class: 'rail__item', role: 'listitem' },
              h('img', { src: piece.imageUrl, alt: '' }),
              h('span', { class: 'rail__title' }, piece.title),
              h('span', { class: 'muted' }, `${fmtKES(piece.priceKES)} · ${sizeBadge(piece)}`),
              h('button', {
                type: 'button',
                class: 'btn btn--ghost btn--sm',
                disabled: Boolean(state.layering),
                'aria-label': `Add ${piece.title} (${CATEGORY_LABEL[piece.category]}) to my look`,
                onClick: () => addToLook(piece),
              }, state.layering === piece.id ? 'Adding…' : '+ Add'),
            ),
          ),
        )
      : null,
  );
}

function reserveBar() {
  const look = lookItems();
  const isLook = look.length > 1;
  const available = look.every((i) => i.status === 'available');
  const total = look.reduce((sum, i) => sum + i.priceKES, 0);
  const label = !available ? STATUS_LABEL[state.item.status] : state.reserving ? 'Opening WhatsApp…' : isLook ? 'Reserve the look' : 'Reserve on WhatsApp';
  return h('div', { class: 'buybar' },
    h('span', { class: 'tag tag--lg' }, fmtKES(total)),
    h('button', { type: 'button', class: 'btn btn--whatsapp', disabled: !available || state.reserving, onClick: reserve }, icon('whatsapp'), label),
  );
}

// ---------------------------------------------------------------- actions

async function addToLook(piece) {
  state.layering = piece.id;
  state.lookError = null;
  render();
  announce(`Adding ${piece.title} to your look. This takes about a minute.`);
  try {
    const started = await api(`tryons/${encodeURIComponent(state.result.id)}/layers`, { method: 'POST', json: { t: state.result.token, itemId: piece.id } });
    state.result = await followTryOn(started);
    state.view = 'you';
    announce(`Your look is ready: ${lookItems().map((i) => i.title).join(' and ')}.`);
  } catch (error) {
    state.lookError = error.message;
  } finally {
    state.layering = null;
    render();
    document.getElementById('media')?.focus({ preventScroll: true });
  }
}

async function reserve() {
  state.reserving = true;
  render();
  try {
    const others = lookItems().map((i) => i.id).filter((pieceId) => pieceId !== state.item.id);
    const { whatsappUrl } = await api(`items/${encodeURIComponent(id)}/reserve`, { method: 'POST', json: others.length ? { with: others } : {} });
    location.href = whatsappUrl;
  } catch (error) {
    state.error = error.message;
  } finally {
    state.reserving = false;
    render();
  }
}

// ---------------------------------------------------------------- page

let tryOn;
let bodyForm;

function render() {
  const { item, shop, result } = state;
  const available = item.status === 'available';
  mount(main,
    h('div', { class: 'item' },
      h('div', { class: 'item__media' }, media()),
      h('div', { class: 'item__info' },
        h('a', { class: 'eyebrow', href: href.shop(shop.handle) }, shop.name),
        h('h1', {}, item.title),
        h('p', { class: 'price' }, fmtKES(item.priceKES)),
        h('p', { class: 'muted' }, [item.size?.measured ? `Fits like ${item.size.measured}` : null, `${item.condition[0].toUpperCase()}${item.condition.slice(1)}`].filter(Boolean).join(' · ')),
        state.error ? h('p', { class: 'alert', role: 'alert' }, state.error) : null,
        available
          ? [
              h('button', { type: 'button', class: 'btn btn--primary btn--block btn--big', 'aria-describedby': 'tryon-hint', onClick: () => tryOn.open() },
                icon('camera'), result ? 'Try with another photo' : 'Try it on me',
              ),
              h('p', { id: 'tryon-hint', class: 'hint' }, 'Upload a photo of yourself and see this piece on you in about a minute.'),
            ]
          : h('p', { class: 'alert' }, `This piece is ${STATUS_LABEL[item.status].toLowerCase()}.`),
        lookCard(),
        sizeCard(),
        fitCard(),
      ),
    ),
    reserveBar(),
  );
}

renderChrome({ back: { href: href.home(), label: 'Back' } });
mount(main, h('div', { class: 'item item--skeleton', 'aria-busy': 'true' }, h('div', { class: 'media card--skeleton' })));

(id ? api(`items/${encodeURIComponent(id)}`) : Promise.reject(Object.assign(new Error('Not found'), { status: 404 })))
  .then(({ item, shop }) => {
    Object.assign(state, { item, shop });
    document.title = `${item.title} · ${shop.name} · Jaribu`;
    renderChrome({ back: { href: href.shop(shop.handle), label: shop.name } });
    tryOn = createTryOn({
      item,
      onResult: (r) => {
        state.result = r;
        state.view = 'you';
        render();
        document.getElementById('media')?.focus({ preventScroll: true });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        announce('Your try-on preview is ready. It shows you wearing the piece.');
      },
    });
    bodyForm = createBodyForm({
      onSave: (b) => {
        state.body = b;
        render();
        const fit = b ? checkFit(state.item, b) : null;
        announce(fit && fit.outcome !== 'unknown' ? `Measurements saved. ${fit.summary}` : 'Measurements cleared.');
      },
    });
    render();
    // Other pieces from this shop, for "complete the look". Not critical: the page works without them.
    api(`shops/${encodeURIComponent(shop.handle)}`)
      .then(({ items }) => { state.shopItems = items.filter((i) => i.id !== item.id); render(); })
      .catch(() => {});
  })
  .catch((error) => errorState(main, error.status === 404 ? 'This piece is no longer listed.' : error.message));
