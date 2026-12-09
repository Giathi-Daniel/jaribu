import { PREFERENCES } from '../../../shared/fit.js';
import { h, icon, mount } from '../lib/dom.js';
import { readLocalJson, writeLocalJson } from '../lib/storage.js';

const KEY = 'jaribu.body';
const FIELDS = [
  ['chest', 'Chest / bust', 'Around the fullest part'],
  ['waist', 'Waist', 'Around your natural waist'],
  ['hips', 'Hips', 'Around the widest part'],
  ['height', 'Height', 'Without shoes'],
];
const LIMITS = { chest: [60, 170], waist: [45, 160], hips: [60, 180], height: [120, 220] };

/** Body measurements live only in this browser. They never reach the server. */
export const loadBody = () => readLocalJson(KEY);

export function createBodyForm({ onSave }) {
  const dialog = h('dialog', { class: 'sheet', 'aria-labelledby': 'body-title' });
  document.body.append(dialog);
  dialog.addEventListener('click', (e) => e.target === dialog && dialog.close());

  function render() {
    const body = loadBody() ?? { preference: 'regular' };
    const form = h('form', { class: 'sheet__body form', method: 'dialog' },
      h('p', { class: 'fineprint' }, icon('lock', { size: 14 }), 'Saved only on this phone. Jaribu never receives your measurements.'),
      h('div', { class: 'fields' },
        FIELDS.map(([name, label, hint]) =>
          h('label', { class: 'field' },
            h('span', {}, label, h('small', {}, ` · ${hint}`)),
            h('span', { class: 'unit' },
              h('input', { name, type: 'number', inputmode: 'decimal', min: LIMITS[name][0], max: LIMITS[name][1], step: '0.5', value: body[name] ?? '' }),
              h('span', {}, 'cm'),
            ),
          ),
        ),
      ),
      h('fieldset', { class: 'segmented' },
        h('legend', {}, 'How do you like clothes to fit?'),
        PREFERENCES.map((p) =>
          h('label', {}, h('input', { type: 'radio', name: 'preference', value: p, checked: body.preference === p }), h('span', {}, p[0].toUpperCase() + p.slice(1))),
        ),
      ),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn btn--ghost', onClick: () => { writeLocalJson(KEY, null); dialog.close(); onSave(null); } }, 'Clear'),
        h('button', { type: 'submit', class: 'btn btn--primary' }, 'Save on this phone'),
      ),
    );

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      const next = { preference: PREFERENCES.includes(data.preference) ? data.preference : 'regular' };
      for (const [name] of FIELDS) {
        const n = Number(data[name]);
        if (data[name] !== '' && n >= LIMITS[name][0] && n <= LIMITS[name][1]) next[name] = n;
      }
      writeLocalJson(KEY, next);
      dialog.close();
      onSave(next);
    });

    mount(dialog,
      h('div', { class: 'sheet__head' },
        h('h2', { id: 'body-title' }, 'Your measurements'),
        h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Close', onClick: () => dialog.close() }, icon('close', { stroke: true })),
      ),
      form,
    );
  }

  return {
    open() {
      render();
      dialog.showModal();
    },
  };
}
