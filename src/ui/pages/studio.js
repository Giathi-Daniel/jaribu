import { api } from '../lib/api.js';
import { h, icon, mount } from '../lib/dom.js';
import { fmtKES, sizeBadge, STATUS_LABEL } from '../lib/format.js';
import { announce, renderChrome } from '../lib/layout.js';
import { href, shareUrl } from '../lib/links.js';
import { preparePhoto } from '../lib/photo.js';
import { acceptSession, hasSession, rememberKey, sellerApi, signIn, signOut } from '../lib/seller.js';
import { followTryOn } from '../lib/tryon-client.js';
import { createPieceForm } from '../views/piece-form.js';

const main = document.getElementById('main');
const state = { studio: null, newKey: null, notice: null, shooting: null };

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
    h('p', { class: 'muted' }, 'Free. No password: you get a seller key instead.'),
    h('label', { class: 'field' }, h('span', {}, 'Shop name'), h('input', { name: 'name', class: 'input', maxlength: 40, required: true, placeholder: 'e.g. Mama Njeri Thrift' })),
    h('label', { class: 'field' }, h('span', {}, 'Shop link'), h('span', { class: 'unit unit--prefix' }, h('span', {}, 'shop/'), h('input', { name: 'handle', maxlength: 30, required: true, pattern: '[a-z0-9-]{3,30}' }))),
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
      h('p', { class: 'lead' }, 'List a piece in a minute. Buyers can try it on, check the real size and reserve it on WhatsApp.'),
    ),
    h('div', { class: 'studio-grid' }, create, login),
  );
}

// ---------------------------------------------------------------- signed in

function keyBanner() {
  const remember = h('input', { type: 'checkbox' });
  return h('section', { class: 'panel panel--key' },
    h('h2', {}, icon('lock'), 'Save your seller key'),
    h('p', {}, 'You need it to sign in. It is shown only once.'),
    h('div', { class: 'keybox' }, h('code', {}, state.newKey), h('button', { type: 'button', class: 'btn btn--ghost', 'aria-label': 'Copy seller key', onClick: (e) => copy(state.newKey, e.currentTarget) }, 'Copy')),
    h('label', { class: 'check' }, remember, h('span', {}, 'Also remember it on this device')),
    h('button', { type: 'button', class: 'btn btn--primary', onClick: () => { rememberKey(state.newKey, remember.checked); state.newKey = null; render(); } }, "I've saved it"),
  );
}

function pieceRow(item) {
  const link = shareUrl(href.item(item.id));
  const stats = item.stats ?? {};
  return h('li', { class: 'piece' },
    h('div', { class: 'piece__thumbs' },
      h('img', { src: item.imageUrl, alt: '', loading: 'lazy' }),
      item.modelImageUrl ? h('img', { src: item.modelImageUrl, alt: `Model shot of ${item.title}`, loading: 'lazy' }) : null,
    ),
    h('div', { class: 'piece__info' },
      h('strong', {}, item.title),
      h('span', { class: 'muted' }, `${fmtKES(item.priceKES)} · ${sizeBadge(item)}`),
      h('span', { class: 'piece__stats' }, `${stats.views ?? 0} views · ${stats.tryons ?? 0} try-ons · ${stats.reserves ?? 0} reservations`),
    ),
    h('div', { class: 'piece__actions' },
      state.studio.modelPhoto?.ready
        ? h('button', {
            type: 'button',
            class: 'btn btn--ghost btn--sm',
            disabled: Boolean(state.shooting),
            'aria-label': `${item.modelImageUrl ? 'Redo' : 'Make'} model shot of ${item.title}`,
            onClick: () => modelShot(item),
          }, state.shooting === item.id ? 'Creating…' : item.modelImageUrl ? 'Redo model shot' : 'Model shot')
        : null,
      h('select', { class: 'input input--sm', 'aria-label': `Status of ${item.title}`, onChange: (e) => updateStatus(item, e.target.value) },
        Object.entries(STATUS_LABEL).map(([value, label]) => h('option', { value, selected: item.status === value }, label))),
      h('button', { type: 'button', class: 'btn btn--ghost btn--sm', 'aria-label': `Copy link to ${item.title}`, onClick: (e) => copy(link, e.currentTarget) }, 'Copy link'),
      h('button', { type: 'button', class: 'btn btn--text btn--sm', 'aria-label': `Remove ${item.title}`, onClick: () => remove(item) }, 'Remove'),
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

async function modelShot(item) {
  state.shooting = item.id;
  render();
  announce(`Creating a model shot of ${item.title}. This takes about a minute.`);
  try {
    const started = await sellerApi(`items/${item.id}/model-shot`, { method: 'POST' });
    await followTryOn(started);
    state.shooting = null;
    await load(`Model shot saved for “${item.title}”. Buyers see it as “On model”.`);
  } catch (err) {
    state.shooting = null;
    await load(err.message);
  }
}

/** Seller's own photo for model shots: held by the try-on provider for 24 h, never by Jaribu. */
function modelPanel() {
  const { modelPhoto } = state.studio;
  let photo = null;
  const preview = h('span', { class: 'muted' }, 'No photo chosen');
  const submit = h('button', { type: 'submit', class: 'btn btn--primary', disabled: true }, modelPhoto.ready ? 'Replace photo' : 'Use this photo');
  const checks = { adult: false, consent: false };
  const ready = () => { submit.disabled = !(photo && checks.adult && checks.consent); };
  const check = (key, text) => h('label', { class: 'check' }, h('input', { type: 'checkbox', onChange: (e) => { checks[key] = e.target.checked; ready(); } }), h('span', {}, text));

  const form = h('form', { class: 'form model-form' },
    h('label', { class: 'btn btn--ghost btn--sm', for: 'model-photo' }, icon('camera', { size: 18 }), 'Choose photo'),
    h('input', { id: 'model-photo', type: 'file', accept: 'image/*', class: 'visually-hidden', onChange: async (e) => {
      try {
        photo = await preparePhoto(e.target.files[0]);
        preview.textContent = 'Photo ready';
      } catch (err) {
        photo = null;
        preview.textContent = err.message;
      }
      ready();
    } }),
    preview,
    check('adult', "I'm 18+ and this is a photo of me."),
    check('consent', 'Use it to create model shots of my pieces.'),
    submit,
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    submit.disabled = true;
    submit.textContent = 'Uploading…';
    const data = new FormData();
    data.set('consent', 'true');
    data.set('adult', 'true');
    data.set('photo', photo.blob, 'model.jpg');
    try {
      await sellerApi('studio/model', { method: 'POST', form: data });
      await load('Model photo ready. Tap “Model shot” on any piece.');
    } catch (err) {
      await load(err.message);
    }
  });

  const until = modelPhoto.ready ? new Date(modelPhoto.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null;
  return h('section', { class: 'panel', 'aria-labelledby': 'model-title' },
    h('h2', { id: 'model-title' }, 'Model shots'),
    h('p', { class: 'hint' }, 'Turn any flat-lay into a photo of the piece being worn, using one photo of yourself.'),
    modelPhoto.ready ? h('p', { class: 'notice notice--inline' }, `Model photo ready until ${until}.`) : null,
    form,
    h('p', { class: 'fineprint' }, icon('lock', { size: 14 }), 'Your photo is kept by the try-on provider for 24 hours only, not by Jaribu.'),
  );
}

const pieceForm = createPieceForm({
  onSubmit: async (fields, blob) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    form.set('photo', blob, 'piece.jpg');
    await sellerApi('items', { method: 'POST', form });
    await load('Listed.');
  },
});

function render() {
  const { shop, items, tryons, mode } = state.studio;
  const shopLink = shareUrl(href.shop(shop.handle));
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
        h('div', { class: 'keybox' }, h('code', {}, shopLink), h('button', { type: 'button', class: 'btn btn--ghost', 'aria-label': 'Copy shop link', onClick: (e) => copy(shopLink, e.currentTarget) }, 'Copy')),
      ),
      h('section', { class: 'panel' },
        h('h2', {}, 'Try-ons today'),
        h('p', { class: 'bigstat' }, `${tryons.usedToday}`, h('small', {}, ` of ${tryons.dailyAllowance} free`)),
        h('span', { class: 'meter meter--ink' }, meter),
        mode === 'demo' ? h('p', { class: 'fineprint' }, 'Demo mode') : null,
      ),
    ),
    modelPanel(),
    h('section', { class: 'band band--tight' },
      h('h2', {}, 'Your pieces'),
      items.length
        ? h('ul', { class: 'pieces' }, items.map(pieceRow))
        : h('div', { class: 'state state--empty' }, h('p', {}, 'No pieces yet.'), h('button', { type: 'button', class: 'btn btn--primary', onClick: () => pieceForm.open() }, 'List a piece')),
    ),
    h('section', { class: 'panel panel--quiet' },
      h('h2', {}, 'Security'),
      h('p', { class: 'muted' }, 'If someone else gets your key, make a new one. The old key stops working immediately.'),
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
