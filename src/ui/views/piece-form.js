import { ADJUSTABLE, CATEGORIES, STRETCH } from '../../../shared/fit.js';
import { LABEL_SYSTEMS, sizeReport } from '../../../shared/sizes.js';
import { h, icon, mount } from '../lib/dom.js';
import { CATEGORY_LABEL } from '../lib/format.js';
import { preparePhoto } from '../lib/photo.js';

/** Which flat measurements to ask for, per category (first one is required). */
const NEEDS = {
  top: ['pitToPit', 'length'],
  jacket: ['pitToPit', 'length'],
  dress: ['pitToPit', 'waistFlat', 'hipsFlat', 'length'],
  trousers: ['waistFlat', 'hipsFlat', 'length'],
  skirt: ['waistFlat', 'hipsFlat', 'length'],
};
const LABEL = { pitToPit: 'Pit to pit', waistFlat: 'Waist (flat)', hipsFlat: 'Hips (flat)', length: 'Length' };
const CONDITIONS = ['like new', 'good', 'well loved'];
const STRETCH_LABEL = { none: 'None', some: 'A little', high: 'Very stretchy' };
const ADJUSTABLE_LABEL = { none: 'No', wrap: 'Wrap tie', elastic: 'Elastic waist', drawstring: 'Drawstring', belt: 'Belt or ties' };

/** A small diagram of where to measure: a flat garment with the tape lines drawn on. */
function measureGuide(category) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 200 160');
  svg.setAttribute('class', 'guide');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Where to measure');
  const lower = category === 'trousers' || category === 'skirt';
  const body = lower
    ? 'M60 20 H140 L150 140 H112 L100 70 L88 140 H50 Z'
    : 'M70 20 L90 14 Q100 26 110 14 L130 20 L170 54 L152 72 L136 60 V146 H64 V60 L48 72 L30 54 Z';
  const lines = lower ? [['M60 28 H140', 'Waist'], ['M56 58 H144', 'Hips']] : [['M64 64 H136', 'Pit to pit']];
  const parts = [`<path d="${body}" fill="#f5f5f4" stroke="#6b6b6b" stroke-width="2"/>`];
  for (const [d, label] of lines) {
    const y = Number(d.split(' ')[1]);
    parts.push(`<path d="${d}" stroke="#0f0f0f" stroke-width="2.5" stroke-dasharray="6 4"/><text x="100" y="${y - 6}" text-anchor="middle" font-size="11" font-weight="600" fill="#0f0f0f">${label}</text>`);
  }
  parts.push(`<path d="M${lower ? 158 : 178} 20 V${lower ? 140 : 146}" stroke="#6b6b6b" stroke-width="1.5" stroke-dasharray="4 4"/><text x="${lower ? 166 : 186}" y="86" font-size="11" font-weight="600" fill="#404040" transform="rotate(90 ${lower ? 166 : 186} 86)">Length</text>`);
  svg.innerHTML = parts.join(''); // static markup only: no user input reaches this string
  return svg;
}

/**
 * "Add a piece" sheet. Shows buyers' size note live as the seller types,
 * so the value of measuring is obvious before they hit save.
 */
export function createPieceForm({ onSubmit }) {
  const dialog = h('dialog', { class: 'sheet sheet--tall', 'aria-labelledby': 'piece-title' });
  document.body.append(dialog);
  dialog.addEventListener('click', (e) => e.target === dialog && dialog.close());

  let photo = null;
  let category = 'top';

  function render(errors = {}, message) {
    const field = (name, label, control, hint) => {
      if (errors[name]) {
        const input = control.matches('input, select') ? control : control.querySelector('input, select');
        input?.setAttribute('aria-invalid', 'true');
        input?.setAttribute('aria-describedby', `err-${name}`);
      }
      return h('label', { class: `field${errors[name] ? ' field--error' : ''}` },
        h('span', {}, label, hint ? h('small', {}, ` · ${hint}`) : null),
        control,
        errors[name] ? h('em', { id: `err-${name}`, class: 'field__error' }, errors[name]) : null,
      );
    };
    const select = (name, options, value, labels = {}) =>
      h('select', { name, class: 'input' }, options.map((o) => h('option', { value: o, selected: o === value }, labels[o] ?? o[0].toUpperCase() + o.slice(1))));
    const numberInput = (name) => h('span', { class: 'unit' }, h('input', { name, type: 'number', inputmode: 'decimal', min: 10, max: 150, step: '0.5' }), h('span', {}, 'cm'));

    const preview = h('p', { class: 'size-preview', 'aria-live': 'polite' });
    const form = h('form', { class: 'sheet__body form', novalidate: true },
      h('label', { for: 'piece-photo', class: `dropzone dropzone--short${photo ? ' dropzone--filled' : ''}` },
        photo ? h('img', { src: photo.previewUrl, alt: 'Piece photo' }) : h('span', { class: 'dropzone__cta' }, icon('camera', { size: 26 }), h('strong', {}, 'Add a photo'), h('span', { class: 'muted' }, 'Laid flat, plain background')),
      ),
      h('input', { id: 'piece-photo', type: 'file', accept: 'image/*', class: 'visually-hidden', onChange: async (e) => {
        try {
          photo = await preparePhoto(e.target.files[0]);
          render(errors);
        } catch (err) {
          render({ ...errors, photo: err.message });
        }
      } }),
      errors.photo ? h('p', { class: 'alert' }, errors.photo) : null,
      field('title', 'Title', h('input', { name: 'title', class: 'input', maxlength: 80, placeholder: 'e.g. 90s denim jacket', required: true })),
      h('div', { class: 'fields' },
        field('category', 'Category', select('category', CATEGORIES, category, CATEGORY_LABEL)),
        field('audience', 'Cut', select('audience', ['womens', 'mens'], 'womens', { womens: "Women's", mens: "Men's" })),
        field('priceKES', 'Price', h('span', { class: 'unit unit--prefix' }, h('span', {}, 'KES'), h('input', { name: 'priceKES', type: 'number', inputmode: 'numeric', min: 1, step: 1, required: true }))),
        field('condition', 'Condition', select('condition', CONDITIONS, 'good')),
        field('labelSystem', 'Label system', select('labelSystem', LABEL_SYSTEMS, 'UK', { LETTER: 'Letter (S/M/L)' })),
        field('labelSize', 'Label says', h('input', { name: 'labelSize', class: 'input', maxlength: 6, placeholder: 'e.g. 12' }), 'optional'),
      ),
      h('fieldset', { class: 'measure' },
        h('legend', {}, icon('ruler', { stroke: true }), 'Measure it flat'),
        h('div', { class: 'measure__grid' },
          measureGuide(category),
          h('div', { class: 'fields fields--one' },
            NEEDS[category].map((name, i) => field(name, LABEL[name], numberInput(name), i === 0 ? 'required' : null))),
        ),
        preview,
      ),
      h('fieldset', { class: 'measure' },
        h('legend', {}, 'Fabric and fit'),
        h('div', { class: 'fields' },
          field('material', 'Material', h('input', { name: 'material', class: 'input', maxlength: 40, placeholder: 'From the care label' }), 'optional'),
          field('stretch', 'Stretch', select('stretch', STRETCH, 'none', STRETCH_LABEL), 'pull it gently'),
          field('adjustable', 'Adjustable', select('adjustable', ADJUSTABLE, 'none', ADJUSTABLE_LABEL)),
        ),
      ),
      message ? h('p', { class: 'alert', role: 'alert' }, message) : null,
      h('button', { type: 'submit', class: 'btn btn--primary btn--block' }, 'List this piece'),
    );

    const values = () => {
      const data = Object.fromEntries(new FormData(form));
      return Object.fromEntries(Object.entries(data).filter(([, v]) => v !== ''));
    };
    const updatePreview = () => {
      const v = values();
      const report = sizeReport({ ...v, pitToPit: Number(v.pitToPit) || undefined });
      preview.textContent = v.pitToPit || v.labelSize ? report.note : 'Buyers see the real size here.';
    };
    form.addEventListener('input', updatePreview);
    form.addEventListener('change', (e) => {
      if (e.target.name === 'category') {
        const kept = values();
        category = e.target.value;
        render();
        restore(kept);
      }
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!photo) return render({ photo: 'Please add a photo of the piece.' });
      const button = form.querySelector('button[type=submit]');
      button.disabled = true;
      button.textContent = 'Listing…';
      const kept = values();
      try {
        await onSubmit(kept, photo.blob);
        photo = null;
        dialog.close();
      } catch (error) {
        const fieldErrors = Object.fromEntries((error.details ?? []).map((d) => [d.path, d.message]));
        render(fieldErrors, error.message);
        restore(kept);
      }
    });

    function restore(kept) {
      for (const [name, value] of Object.entries(kept)) {
        const input = dialog.querySelector(`[name="${name}"]`);
        if (input && name !== 'category') input.value = value;
      }
      updatePreview();
    }

    mount(dialog,
      h('div', { class: 'sheet__head' },
        h('h2', { id: 'piece-title' }, 'List a piece'),
        h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Close', onClick: () => dialog.close() }, icon('close', { stroke: true })),
      ),
      form,
    );
    updatePreview();
  }

  return {
    open() {
      photo = null;
      category = 'top';
      render();
      dialog.showModal();
    },
  };
}
