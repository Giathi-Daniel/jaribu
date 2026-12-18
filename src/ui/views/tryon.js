import { accessCode, api } from '../lib/api.js';
import { h, icon, mount } from '../lib/dom.js';
import { BASE } from '../lib/links.js';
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
  let sample = false; // the AI-generated sample model: no real person, so no consent needed

  async function useSample() {
    try {
      const res = await fetch(`${BASE}samples/model.jpg`);
      if (!res.ok) throw new Error('The sample photo could not be loaded.');
      const blob = await res.blob();
      if (photo) URL.revokeObjectURL(photo.previewUrl);
      photo = await preparePhoto(new File([blob], 'sample.jpg', { type: blob.type }));
      sample = true;
      agree = { adult: true, consent: true };
      choose();
    } catch (err) {
      choose({ message: err.message });
    }
  }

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
          if (sample) agree = { adult: false, consent: false }; // a real photo needs its own consent
          sample = false;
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
        h('div', { class: 'row--start' },
          photo ? h('label', { for: 'tryon-photo', class: 'linkish' }, sample ? 'Use my own photo' : 'Use a different photo') : null,
          sample ? null : h('button', { type: 'button', class: 'linkish', onClick: useSample }, 'Try a sample model'),
        ),
        sample ? h('p', { class: 'fineprint' }, 'Sample model, AI-generated.') : null,
        error ? h('p', { class: 'alert', role: 'alert' }, error.message, error.tip ? h('span', { class: 'alert__tip' }, error.tip) : null) : null,
        sample ? null : check('adult', "I'm 18+ and this is me."),
        sample ? null : check('consent', 'Use this photo for my preview.'),
        submit,
        h('p', { class: 'fineprint' }, icon('lock', { size: 14 }), 'Jaribu doesn\'t keep your photo.'),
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
      error.code === 'ACCESS_DENIED' ? h('p', { class: 'alert', role: 'alert' }, error.message) : null,
      h('label', { class: 'field' }, 'Access code', input),
      h('button', { type: 'submit', class: 'btn btn--primary btn--block' }, 'Continue'),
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
