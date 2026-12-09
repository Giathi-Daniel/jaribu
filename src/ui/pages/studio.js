import { api } from '../lib/api.js';
import { h, icon, mount } from '../lib/dom.js';
import { fmtKES, sizeBadge, STATUS_LABEL } from '../lib/format.js';
import { renderChrome } from '../lib/layout.js';
import { acceptSession, hasSession, rememberKey, sellerApi, signIn, signOut } from '../lib/seller.js';
import { createPieceForm } from '../views/piece-form.js';

const main = document.getElementById('main');
const state = { studio: null, newKey: null, notice: null };

const slugify = (s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);

async function copy(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    const label = button.textContent;
    button.textContent = 'Copied';
    setTimeout(() => { button.textContent = label; }, 1500);
  } catch {
    window.prompt('Copy this:', text); // clipboard blocked: let the seller copy by hand
  }
}

// ---------------------------------------------------------------- signed out

function welcome(error) {
  const create = h('form', { class: 'panel form', novalidate: true },
    h('h2', {}, 'Open your shop'),
    h('p', { class: 'muted' }, 'Free. No account, no password: you get a seller key to keep.'),
    h('label', { class: 'field' }, h('span', {}, 'Shop name'), h('input', { name: 'name', class: 'input', maxlength: 40, required: true, placeholder: 'e.g. Mama Njeri Thrift' })),
    h('label', { class: 'field' }, h('span', {}, 'Shop link'), h('span', { class: 'unit unit--prefix' }, h('span', {}, '/s/'), h('input', { name: 'handle', maxlength: 30, required: true, pattern: '[a-z0-9-]{3,30}' }))),
    h('label', { class: 'field' }, h('span', {}, 'WhatsApp number', h('small', {}, ' · buyers reserve here')), h('input', { name: 'whatsapp', class: 'input', type: 'tel', inputmode: 'tel', required: true, placeholder: '+254 7XX XXX XXX' })),
    h('label', { class: 'field' }, h('span', {}, 'City'), h('input', { name: 'city', class: 'input', maxlength: 40, value: 'Nairobi' })),
    error?.form === 'create' ? h('p', { class: 'alert', role: 'alert' }, error.message) : null,
    h('button', { type: 'submit', class: 'btn btn--primary btn--block' }, 'Open my shop'),
  );
  const name = create.querySelector('[name=name]');
  const handle = create.querySelector('[name=handle]');
  let handleTouched = false;
  handle.addEventListener('input', () => { handleTouched = true; });
  name.addEventListener('input', () => { if (!handleTouched) handle.value = slugify(name.value); });
  create.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(create));
    try {
      const res = await api('shops', { method: 'POST', json: { ...data, handle: slugify(data.handle) } });
      rememberKey(res.sellerKey, false);
      acceptSession(res.session);
      state.newKey = res.sellerKey;
      await load();
    } catch (err) {
      welcome({ form: 'create', message: err.message });
    }
  });

  const login = h('form', { class: 'panel form' },
    h('h2', {}, 'Already selling?'),
    h('label', { class: 'field' }, h('span', {}, 'Seller key'), h('input', { name: 'key', class: 'input mono', autocomplete: 'off', spellcheck: 'false', placeholder: 'jk_…', required: true })),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'remember' }), h('span', {}, 'Remember on this device')),
    error?.form === 'login' ? h('p', { class: 'alert', role: 'alert' }, error.message) : null,
    h('button', { type: 'submit', class: 'btn btn--ghost btn--block' }, 'Sign in'),
  );
  login.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = new FormData(login);
    try {
      await signIn(String(data.get('key')), data.get('remember') === 'on');
      await load();
    } catch (err) {
      welcome({ form: 'login', message: err.status === 401 ? 'That key did not match a shop.' : err.message });
    }
  });

  mount(main,
    h('section', { class: 'shophead' },
      h('p', { class: 'eyebrow' }, 'Seller studio'),
      h('h1', {}, 'Sell thrift people can try on.'),
      h('p', { class: 'lead' }, 'List a piece in a minute. Every listing link comes with try-on, a real-size check and one-tap WhatsApp reservations.'),
    ),
    h('div', { class: 'studio-grid' }, create, login),
  );
}

// ---------------------------------------------------------------- signed in

function keyBanner() {
  const remember = h('input', { type: 'checkbox' });
  return h('section', { class: 'panel panel--key' },
    h('h2', {}, icon('lock'), 'Save your seller key'),
    h('p', {}, 'This is the only way back into your shop. It is shown once. Save it in your notes or password manager.'),
    h('div', { class: 'keybox' }, h('code', {}, state.newKey), h('button', { type: 'button', class: 'btn btn--ghost', onClick: (e) => copy(state.newKey, e.currentTarget) }, 'Copy')),
    h('label', { class: 'check' }, remember, h('span', {}, 'Also remember it on this device')),
    h('button', { type: 'button', class: 'btn btn--primary', onClick: () => { rememberKey(state.newKey, remember.checked); state.newKey = null; render(); } }, "I've saved it"),
  );
}

function pieceRow(item) {
  const link = `${location.origin}/i/${item.id}`;
  const stats = item.stats ?? {};
  return h('li', { class: 'piece' },
    h('img', { src: item.imageUrl, alt: '', loading: 'lazy' }),
    h('div', { class: 'piece__info' },
      h('strong', {}, item.title),
      h('span', { class: 'muted' }, `${fmtKES(item.priceKES)} · ${sizeBadge(item)}`),
      h('span', { class: 'piece__stats' }, `${stats.views ?? 0} views · ${stats.tryons ?? 0} try-ons · ${stats.reserves ?? 0} reservations`),
    ),
    h('div', { class: 'piece__actions' },
      h('select', { class: 'input input--sm', 'aria-label': `Status of ${item.title}`, onChange: (e) => updateStatus(item, e.target.value) },
        Object.entries(STATUS_LABEL).map(([value, label]) => h('option', { value, selected: item.status === value }, label))),
      h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onClick: (e) => copy(link, e.currentTarget) }, 'Copy link'),
      h('button', { type: 'button', class: 'btn btn--text btn--sm', onClick: () => remove(item) }, 'Remove'),
    ),
  );
}

async function updateStatus(item, status) {
  try {
    await sellerApi(`items/${item.id}`, { method: 'PATCH', json: { status } });
    await load(`Marked “${item.title}” as ${STATUS_LABEL[status].toLowerCase()}.`);
  } catch (err) {
    await load(err.message);
  }
}

async function remove(item) {
  if (!window.confirm(`Remove “${item.title}” from your shop?`)) return;
  try {
    await sellerApi(`items/${item.id}`, { method: 'DELETE' });
    await load(`Removed “${item.title}”.`);
  } catch (err) {
    await load(err.message);
  }
}

async function rotateKey() {
  if (!window.confirm('Make a new seller key? Your current key will stop working everywhere, immediately.')) return;
  try {
    const res = await sellerApi('studio/key', { method: 'POST' });
    rememberKey(res.sellerKey, false);
    acceptSession(res.session);
    state.newKey = res.sellerKey;
    await load('New key issued. The old one no longer works.');
  } catch (err) {
    await load(err.message);
  }
}

const pieceForm = createPieceForm({
  onSubmit: async (fields, blob) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    form.set('photo', blob, 'piece.jpg');
    await sellerApi('items', { method: 'POST', form });
    await load('Listed. Share the link and buyers can try it on.');
  },
});

function render() {
  const { shop, items, tryons, credits, mode } = state.studio;
  const shopLink = `${location.origin}/s/${shop.handle}`;
  const pct = Math.min(100, Math.round((tryons.usedToday / Math.max(1, tryons.dailyAllowance)) * 100));
  const meter = h('i', {});
  meter.style.width = `${pct}%`;

  mount(main,
    h('section', { class: 'shophead shophead--row' },
      h('div', {},
        h('p', { class: 'eyebrow' }, 'Seller studio'),
        h('h1', {}, shop.name),
        h('p', { class: 'muted' }, `${items.length} piece${items.length === 1 ? '' : 's'} · WhatsApp +${shop.whatsapp}`),
      ),
      h('button', { type: 'button', class: 'btn btn--primary', onClick: () => pieceForm.open() }, '+ List a piece'),
    ),
    state.newKey ? keyBanner() : null,
    state.notice ? h('p', { class: 'notice', role: 'status' }, state.notice) : null,
    h('div', { class: 'studio-grid studio-grid--stats' },
      h('section', { class: 'panel' },
        h('h2', {}, 'Your shop link'),
        h('div', { class: 'keybox' }, h('code', {}, shopLink), h('button', { type: 'button', class: 'btn btn--ghost', onClick: (e) => copy(shopLink, e.currentTarget) }, 'Copy')),
        h('p', { class: 'fineprint' }, 'Put it in your TikTok or Instagram bio, or your WhatsApp status.'),
      ),
      h('section', { class: 'panel' },
        h('h2', {}, 'Try-ons today'),
        h('p', { class: 'bigstat' }, `${tryons.usedToday}`, h('small', {}, ` of ${tryons.dailyAllowance} free`)),
        h('span', { class: 'meter meter--ink' }, meter),
        h('p', { class: 'fineprint' }, mode === 'demo' ? 'Demo mode: try-ons show the garment until the API key is set.' : credits !== null ? `${credits} platform credits remaining.` : 'Resets at midnight.'),
      ),
    ),
    h('section', { class: 'band band--tight' },
      h('h2', {}, 'Your pieces'),
      items.length
        ? h('ul', { class: 'pieces' }, items.map(pieceRow))
        : h('div', { class: 'state state--empty' }, h('p', {}, 'No pieces yet. List your first one: a photo, a price and two flat measurements.'), h('button', { type: 'button', class: 'btn btn--primary', onClick: () => pieceForm.open() }, 'List a piece')),
    ),
    h('section', { class: 'panel panel--quiet' },
      h('h2', {}, 'Security'),
      h('p', { class: 'muted' }, 'Sessions last 15 minutes and renew automatically. If your key leaks, make a new one: the old key and every session stop working at once.'),
      h('div', { class: 'row row--start' },
        h('button', { type: 'button', class: 'btn btn--ghost', onClick: rotateKey }, 'Make a new key'),
        h('button', { type: 'button', class: 'btn btn--text', onClick: () => { signOut(); state.studio = null; welcome(); } }, 'Sign out'),
      ),
    ),
  );
}

async function load(notice = null) {
  try {
    state.studio = await sellerApi('studio');
    state.notice = notice;
    render();
  } catch (err) {
    if (err.status === 401) {
      signOut();
      welcome({ form: 'login', message: 'Your session ended. Please sign in again.' });
    } else {
      mount(main, h('div', { class: 'state' }, h('p', {}, err.message), h('button', { type: 'button', class: 'btn', onClick: () => load() }, 'Try again')));
    }
  }
}

renderChrome();
if (hasSession()) load();
else welcome();
