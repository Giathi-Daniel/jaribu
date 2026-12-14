import { accessCode, api } from '../lib/api.js';
import { h, icon, mount } from '../lib/dom.js';
import { preparePhoto } from '../lib/photo.js';
import { followTryOn } from '../lib/tryon-client.js';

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
      header('Try it on'),
      h('div', { class: 'sheet__body' },
        h('label', { for: 'tryon-photo', class: `dropzone${photo ? ' dropzone--filled' : ''}` },
          photo
            ? h('img', { src: photo.previewUrl, alt: 'Your photo' })
            : h('span', { class: 'dropzone__cta' }, icon('camera', { size: 28 }), h('strong', {}, 'Add a photo of you'), h('span', { class: 'muted' }, 'Full length, good light')),
        ),
        fileInput,
        photo ? h('label', { for: 'tryon-photo', class: 'linkish' }, 'Use a different photo') : null,
        error ? h('p', { class: 'alert', role: 'alert' }, error.message, error.tip ? h('span', { class: 'alert__tip' }, error.tip) : null) : null,
        check('adult', "I'm 18+ and this is me."),
        check('consent', 'Use this photo to create my preview.'),
        submit,
        h('p', { class: 'fineprint' }, icon('lock', { size: 14 }), 'Your photo is only used for this preview. Jaribu does not keep it.'),
      ),
    );
  }

  /** Live try-on can be limited to invited testers (judges, pilot shoppers) to protect credits. */
  function askCode(error) {
    const input = h('input', { name: 'access', class: 'input', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', required: true, minlength: 12, maxlength: 128 });
    const form = h('form', {
      class: 'sheet__body',
      onSubmit: (e) => {
        e.preventDefault();
        accessCode.set(input.value.trim());
        run();
      },
    },
      h('p', {}, 'Live try-on is open to invited testers while Jaribu is in pilot.'),
      error.code === 'ACCESS_DENIED' ? h('p', { class: 'alert', role: 'alert' }, error.message) : null,
      h('label', { class: 'field' }, 'Access code', input),
      h('button', { type: 'submit', class: 'btn btn--primary btn--block' }, 'Continue'),
      h('p', { class: 'fineprint' }, 'You can still check the fit with your measurements without a code.'),
    );
    mount(dialog, header('Access code'), form);
    input.focus();
  }

  function progress(stage) {
    const stages = ['Uploading your photo', 'Dressing you in the piece', 'Finishing touches'];
    mount(dialog,
      header('Creating your preview'),
      h('div', { class: 'sheet__body' },
        h('div', { class: 'dropzone dropzone--filled dropzone--busy' }, h('img', { src: photo.previewUrl, alt: '' }), h('span', { class: 'scan', 'aria-hidden': 'true' })),
        h('ol', { class: 'progress', 'aria-live': 'polite' }, stages.map((s, i) => h('li', { class: i < stage ? 'done' : i === stage ? 'now' : '' }, s))),
        h('p', { class: 'muted center' }, 'About a minute.'),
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
      const started = await api('tryons', { method: 'POST', form });
      progress(1);
      const result = await followTryOn(started, { onTick: (i) => i === 8 && progress(2) });
      close();
      onResult(result);
    } catch (error) {
      if (error.code === 'ACCESS_REQUIRED' || error.code === 'ACCESS_DENIED') {
        accessCode.clear();
        return askCode(error);
      }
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
