import { api, ApiError } from '../lib/api.js';
import { h, icon, mount } from '../lib/dom.js';
import { preparePhoto } from '../lib/photo.js';

const POLL_MS = 2000;
const MAX_POLLS = 60; // two minutes; the API usually answers in under one

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Try-on sheet: choose a photo → agree → run → result.
 * Owns its own <dialog>; reports the result through onResult.
 */
export function createTryOn({ item, onResult }) {
  const dialog = h('dialog', { class: 'sheet', 'aria-labelledby': 'tryon-title' });
  document.body.append(dialog);
  let photo = null;
  let agree = { adult: false, consent: false };

  const close = () => dialog.close();
  dialog.addEventListener('click', (e) => e.target === dialog && close()); // tap backdrop to close

  const header = (title) =>
    h('div', { class: 'sheet__head' },
      h('h2', { id: 'tryon-title' }, title),
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Close', onClick: close }, icon('close', { stroke: true })),
    );

  function choose(error) {
    const ready = () => Boolean(photo && agree.adult && agree.consent);
    const submit = h('button', { type: 'button', class: 'btn btn--primary btn--block', disabled: !ready(), onClick: run }, 'See it on me');
    const fileInput = h('input', {
      type: 'file',
      accept: 'image/*',
      class: 'visually-hidden',
      id: 'tryon-photo',
      onChange: async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          if (photo) URL.revokeObjectURL(photo.previewUrl);
          photo = await preparePhoto(file);
          choose();
        } catch (err) {
          photo = null;
          choose({ message: err.message });
        }
      },
    });
    const check = (key, text) =>
      h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: agree[key], onChange: (e) => { agree[key] = e.target.checked; submit.disabled = !ready(); } }),
        h('span', {}, text),
      );

    mount(dialog,
      header(`Try on: ${item.title}`),
      h('div', { class: 'sheet__body' },
        h('label', { for: 'tryon-photo', class: `dropzone${photo ? ' dropzone--filled' : ''}` },
          photo
            ? h('img', { src: photo.previewUrl, alt: 'Your photo' })
            : h('span', { class: 'dropzone__cta' }, icon('camera', { size: 28 }), h('strong', {}, 'Choose a photo of you'), h('span', { class: 'muted' }, 'Full length, facing the camera, good light')),
        ),
        fileInput,
        photo ? h('label', { for: 'tryon-photo', class: 'linkish' }, 'Use a different photo') : null,
        error ? h('p', { class: 'alert', role: 'alert' }, error.message, error.tip ? h('span', { class: 'alert__tip' }, error.tip) : null) : null,
        check('adult', 'I am 18 or older, and this is a photo of me.'),
        check('consent', 'I agree to this photo being sent to our try-on provider to create my preview. Jaribu does not store it.'),
        submit,
        h('p', { class: 'fineprint' }, icon('lock', { size: 14 }), 'The photo is resized and stripped of location data on your phone before upload.'),
      ),
    );
  }

  function progress(stage) {
    const stages = ['Uploading your photo', 'Dressing you in the piece', 'Finishing touches'];
    mount(dialog,
      header('Creating your preview'),
      h('div', { class: 'sheet__body' },
        h('div', { class: 'dropzone dropzone--filled dropzone--busy' }, h('img', { src: photo.previewUrl, alt: '' }), h('span', { class: 'scan', 'aria-hidden': 'true' })),
        h('ol', { class: 'progress', 'aria-live': 'polite' }, stages.map((s, i) => h('li', { class: i < stage ? 'done' : i === stage ? 'now' : '' }, s))),
        h('p', { class: 'muted center' }, 'Usually under a minute. Keep this page open.'),
      ),
    );
  }

  async function run() {
    progress(0);
    try {
      const form = new FormData();
      form.set('itemId', item.id);
      form.set('adult', String(agree.adult));
      form.set('consent', String(agree.consent));
      form.set('photo', photo.blob, 'photo.jpg');
      let result = await api('tryons', { method: 'POST', form });
      progress(1);

      for (let i = 0; result.status === 'pending' && i < MAX_POLLS; i++) {
        await sleep(POLL_MS);
        if (i === 8) progress(2);
        const next = await api(`tryons/${encodeURIComponent(result.id)}?t=${encodeURIComponent(result.token)}`);
        result = { ...result, ...next };
      }
      if (result.status !== 'success') throw new ApiError(504, { error: 'This is taking longer than usual. Please try again in a moment.' });

      close();
      onResult({ url: result.resultUrl, demo: result.demo, cached: result.cached });
    } catch (error) {
      choose({ message: error.message, tip: error.tip });
    }
  }

  return {
    open() {
      choose();
      dialog.showModal();
    },
  };
}
