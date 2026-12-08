/**
 * Size normalisation for secondhand clothing.
 *
 * Thrift stock arrives with labels from many countries and decades, so the label
 * is a weak signal. A flat measurement is not. We convert both to one modern
 * letter size and flag pieces whose label disagrees with what the tape says.
 */

export const AUDIENCES = Object.freeze(['womens', 'mens']);

/** Body chest/bust ranges (cm) per modern letter size: [min, max). */
const BODY_CHEST = Object.freeze({
  womens: [['XS', 76, 82], ['S', 82, 88], ['M', 88, 94], ['L', 94, 102], ['XL', 102, 110], ['XXL', 110, 120]],
  mens: [['XS', 80, 88], ['S', 88, 96], ['M', 96, 104], ['L', 104, 112], ['XL', 112, 120], ['XXL', 120, 130]],
});

/** Label → letter size. Womenswear varies most across systems, so it has the fullest table. */
const LABELS = Object.freeze({
  womens: {
    UK: { 4: 'XS', 6: 'XS', 8: 'S', 10: 'S', 12: 'M', 14: 'L', 16: 'L', 18: 'XL', 20: 'XXL' },
    US: { 0: 'XS', 2: 'XS', 4: 'S', 6: 'S', 8: 'M', 10: 'L', 12: 'L', 14: 'XL', 16: 'XXL' },
    EU: { 32: 'XS', 34: 'XS', 36: 'S', 38: 'S', 40: 'M', 42: 'L', 44: 'L', 46: 'XL', 48: 'XXL' },
  },
  mens: {
    // Menswear chest labels are in inches in UK/US, cm-based numbers in EU.
    UK: { 34: 'XS', 36: 'S', 38: 'M', 40: 'M', 42: 'L', 44: 'XL', 46: 'XL', 48: 'XXL' },
    US: { 34: 'XS', 36: 'S', 38: 'M', 40: 'M', 42: 'L', 44: 'XL', 46: 'XL', 48: 'XXL' },
    EU: { 44: 'XS', 46: 'S', 48: 'M', 50: 'L', 52: 'L', 54: 'XL', 56: 'XXL' },
  },
});

export const LETTERS = Object.freeze(['XS', 'S', 'M', 'L', 'XL', 'XXL']);
export const LABEL_SYSTEMS = Object.freeze(['LETTER', 'UK', 'US', 'EU']);

/** Typical ease a garment has over the body chest at a regular fit, by category (cm). */
export const REGULAR_EASE = Object.freeze({ top: 10, dress: 8, jacket: 14 });

/** @returns {string|null} letter size the label claims, or null if unknown */
export function labelToLetter(audience, system, value) {
  const raw = String(value ?? '').trim().toUpperCase();
  if (!raw) return null;
  if (system === 'LETTER') return LETTERS.includes(raw) ? raw : null;
  return LABELS[audience]?.[system]?.[Number(raw)] ?? null;
}

/** Letter size for a body (or garment-derived body) chest in cm. */
export function chestToLetter(audience, chestCm) {
  const bands = BODY_CHEST[audience];
  if (!bands || !(chestCm > 0)) return null;
  if (chestCm < bands[0][1]) return bands[0][0];
  const hit = bands.find(([, min, max]) => chestCm >= min && chestCm < max);
  return hit ? hit[0] : bands.at(-1)[0];
}

/**
 * What size the piece really is, judged by its flat chest measurement.
 * Garment circumference minus regular ease ≈ the body it was cut for.
 */
export function measuredLetter({ audience, category, pitToPit }) {
  const ease = REGULAR_EASE[category];
  if (ease === undefined || !(pitToPit > 0)) return null;
  return chestToLetter(audience, pitToPit * 2 - ease);
}

const step = (a, b) => LETTERS.indexOf(a) - LETTERS.indexOf(b);

/**
 * Compare label against tape. `drift` > 0 means the piece is bigger than its label says.
 * @returns {{label:string|null, measured:string|null, drift:number|null, note:string}}
 */
export function sizeReport(item) {
  const label = labelToLetter(item.audience, item.labelSystem, item.labelSize);
  const measured = measuredLetter(item);
  if (!measured) return { label, measured, drift: null, note: label ? `Label size ${label}.` : 'No size information.' };
  if (!label) return { label, measured, drift: null, note: `Measures like a modern ${measured}.` };
  const drift = step(measured, label);
  const labelText = item.labelSystem === 'LETTER' ? item.labelSize : `${item.labelSystem} ${item.labelSize}`;
  const note =
    drift === 0
      ? `Label ${labelText} is true to size: measures like a modern ${measured}.`
      : `Label says ${labelText}, but it measures like a modern ${measured}. It runs ${drift > 0 ? 'large' : 'small'}.`;
  return { label, measured, drift, note };
}
