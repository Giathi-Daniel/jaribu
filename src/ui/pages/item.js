import { checkFit } from '../../../shared/fit.js';
import { api } from '../lib/api.js';
import { h, icon, mount } from '../lib/dom.js';
import { fmtKES, MEASUREMENT_LABEL, STATUS_LABEL } from '../lib/format.js';
import { errorState, renderChrome } from '../lib/layout.js';
import { createBodyForm, loadBody } from '../views/body.js';
import { createTryOn } from '../views/tryon.js';

const id = decodeURIComponent(location.pathname.split('/').filter(Boolean).pop() ?? '');
const main = document.getElementById('main');
const state = { item: null, shop: null, body: loadBody(), result: null, view: 'original', reserving: false, error: null };

const VERDICT = {
  fits: ['Fits you', 'good'],
  tight: ['Likely too tight', 'bad'],
  loose: ['Roomier than you like', 'warn'],
  unknown: ['Check the fit', 'neutral'],
};

function media() {
  const { item, result, view } = state;
  const showingResult = result && view === 'result';
  return h('figure', { class: 'media' },
    h('img', { src: showingResult ? result.url : item.imageUrl, alt: showingResult ? `AI preview of you wearing ${item.title}` : item.title }),
    showingResult ? h('figcaption', { class: 'badge-ai' }, result.demo ? 'Demo mode · garment shown' : 'AI-generated preview') : null,
    result
      ? h('div', { class: 'toggle', role: 'group', 'aria-label': 'Photo view' },
          [['original', 'The piece'], ['result', 'On you']].map(([v, label]) =>
            h('button', { type: 'button', 'aria-pressed': String(view === v), onClick: () => { state.view = v; render(); } }, label),
          ),
        )
      : null,
  );
}

function sizeCard() {
  const { item } = state;
  const measurements = Object.entries(MEASUREMENT_LABEL).filter(([k]) => item[k]);
  const drift = item.size?.drift;
  return h('section', { class: 'panel' },
    h('h2', {}, icon('ruler', { stroke: true }), 'Real size'),
    h('p', { class: `size-note${drift ? ' size-note--warn' : ''}` }, item.size.note),
    h('dl', { class: 'measures' }, measurements.map(([k, label]) => h('div', {}, h('dt', {}, label), h('dd', {}, `${item[k]} cm`)))),
    h('p', { class: 'fineprint' }, 'Measured flat by the seller. Pit to pit is half the chest width.'),
  );
}

function fitCard(bodyForm) {
  const { item, body } = state;
  const fit = body ? checkFit(item, body) : null;
  const [label, tone] = VERDICT[fit?.verdict ?? 'unknown'];
  return h('section', { class: 'panel' },
    h('h2', {}, 'Fit check'),
    fit && fit.verdict !== 'unknown'
      ? [
          h('div', { class: `verdict verdict--${tone}` }, h('strong', {}, label), h('span', { class: 'meter', 'aria-label': `Fit score ${fit.score} of 100` }, h('i', { 'data-score': fit.score }))),
          h('p', {}, fit.details),
          fit.length ? h('p', { class: 'muted' }, `Length: ${fit.length} (approx.)`) : null,
          h('button', { type: 'button', class: 'linkish', onClick: () => bodyForm.open() }, 'Edit my measurements'),
        ]
      : [
          h('p', {}, 'Add your measurements once and every piece tells you how it will fit, using the garment’s real size.'),
          h('button', { type: 'button', class: 'btn btn--ghost btn--block', onClick: () => bodyForm.open() }, 'Add my measurements'),
          h('p', { class: 'fineprint' }, icon('lock', { size: 14 }), 'Stays on this phone.'),
        ],
  );
}

function reserveBar() {
  const { item, reserving } = state;
  const available = item.status === 'available';
  return h('div', { class: 'buybar' },
    h('span', { class: 'tag tag--lg' }, fmtKES(item.priceKES)),
    h('button', {
      type: 'button',
      class: 'btn btn--whatsapp',
      disabled: !available || reserving,
      onClick: reserve,
    }, icon('whatsapp'), available ? (reserving ? 'Opening WhatsApp…' : 'Reserve on WhatsApp') : STATUS_LABEL[item.status]),
  );
}

async function reserve() {
  state.reserving = true;
  render();
  try {
    const { whatsappUrl } = await api(`items/${encodeURIComponent(id)}/reserve`, { method: 'POST' });
    location.href = whatsappUrl;
  } catch (error) {
    state.error = error.message;
  } finally {
    state.reserving = false;
    render();
  }
}

let tryOn;
let bodyForm;

function render() {
  const { item, shop, result } = state;
  const available = item.status === 'available';
  mount(main,
    h('div', { class: 'item' },
      h('div', { class: 'item__media' }, media()),
      h('div', { class: 'item__info' },
        h('a', { class: 'eyebrow', href: `/s/${shop.handle}` }, shop.name),
        h('h1', {}, item.title),
        h('p', { class: 'muted' }, [item.size?.measured ? `Fits like ${item.size.measured}` : null, `${item.condition} condition`].filter(Boolean).join(' · ')),
        state.error ? h('p', { class: 'alert', role: 'alert' }, state.error) : null,
        available
          ? h('button', { type: 'button', class: 'btn btn--primary btn--block btn--big', onClick: () => tryOn.open() },
              icon('camera'), result ? 'Try with another photo' : 'Try it on me',
            )
          : h('p', { class: 'alert' }, `This piece is ${STATUS_LABEL[item.status].toLowerCase()}.`),
        sizeCard(),
        fitCard(bodyForm),
      ),
    ),
    reserveBar(),
  );
  // Score bar width set via CSSOM (CSP forbids inline style attributes).
  main.querySelectorAll('.meter i').forEach((el) => { el.style.width = `${el.dataset.score}%`; });
}

renderChrome({ back: { href: '/', label: 'Back' } });
mount(main, h('div', { class: 'item item--skeleton', 'aria-busy': 'true' }, h('div', { class: 'media card--skeleton' })));

api(`items/${encodeURIComponent(id)}`)
  .then(({ item, shop }) => {
    Object.assign(state, { item, shop });
    document.title = `${item.title} · ${shop.name} · Jaribu`;
    renderChrome({ back: { href: `/s/${shop.handle}`, label: shop.name } });
    tryOn = createTryOn({ item, onResult: (r) => { state.result = r; state.view = 'result'; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); } });
    bodyForm = createBodyForm({ onSave: (b) => { state.body = b; render(); } });
    render();
  })
  .catch((error) => errorState(main, error.status === 404 ? 'This piece is no longer listed.' : error.message));
