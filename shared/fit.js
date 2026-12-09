/**
 * Fit check: compares a garment's real (flat) measurements with the shopper's body.
 * Pure and dependency-free so it runs in the browser, where body measurements stay.
 *
 * Ease = garment circumference − body circumference. Flat measurements are doubled.
 */

export const CATEGORIES = Object.freeze(['top', 'dress', 'jacket', 'trousers', 'skirt']);
export const PREFERENCES = Object.freeze(['fitted', 'regular', 'relaxed']);

/** Ease bands in cm, as [upper bound, label]. Layering pieces need more room. */
const BANDS = [
  [-2, 'too tight'],
  [2, 'very close'],
  [8, 'fitted'],
  [16, 'regular'],
  [26, 'relaxed'],
  [Infinity, 'oversized'],
];
const LAYER_OFFSET = { jacket: 4 };
const PREFERRED_BAND = { fitted: 'fitted', regular: 'regular', relaxed: 'relaxed' };
const BAND_ORDER = BANDS.map(([, label]) => label);

/** Which body dimensions matter for each category, and which flat measurement maps to them. */
const DIMENSIONS = {
  top: [['chest', 'pitToPit']],
  jacket: [['chest', 'pitToPit']],
  dress: [['chest', 'pitToPit'], ['waist', 'waistFlat'], ['hips', 'hipsFlat']],
  trousers: [['waist', 'waistFlat'], ['hips', 'hipsFlat']],
  skirt: [['waist', 'waistFlat'], ['hips', 'hipsFlat']],
};

export function bandFor(ease, category) {
  const adjusted = ease - (LAYER_OFFSET[category] ?? 0);
  return BANDS.find(([upper]) => adjusted < upper)[1];
}

/** Rough length read from length ÷ height. Labelled approximate in the UI. */
function lengthNote(category, length, height) {
  if (!(length > 0) || !(height > 0)) return null;
  const r = length / height;
  if (category === 'top' || category === 'jacket') return r < 0.36 ? 'cropped' : r < 0.43 ? 'hits at the hip' : 'long, past the hip';
  if (category === 'dress' || category === 'skirt') {
    const ratio = category === 'skirt' ? r + 0.22 : r; // a skirt starts at the waist, not the shoulder
    return ratio < 0.5 ? 'mini length' : ratio < 0.62 ? 'about knee length' : 'midi to maxi length';
  }
  if (category === 'trousers') return r < 0.5 ? 'cropped or shorts' : r < 0.58 ? 'ankle length' : 'full length';
  return null;
}

/**
 * @param {{category:string, pitToPit?:number, waistFlat?:number, hipsFlat?:number, length?:number}} garment
 * @param {{chest?:number, waist?:number, hips?:number, height?:number, preference?:string}} body
 * @returns {{verdict:'fits'|'tight'|'loose'|'unknown', score:number|null, dimensions:object[], length:string|null, summary:string}}
 */
export function checkFit(garment, body) {
  const preference = PREFERENCES.includes(body.preference) ? body.preference : 'regular';
  const dimensions = (DIMENSIONS[garment.category] ?? [])
    .filter(([part, flat]) => garment[flat] > 0 && body[part] > 0)
    .map(([part, flat]) => {
      const ease = Math.round(garment[flat] * 2 - body[part]);
      return { part, ease, band: bandFor(ease, garment.category) };
    });

  const length = lengthNote(garment.category, garment.length, body.height);
  if (!dimensions.length) {
    return { verdict: 'unknown', score: null, dimensions, length, details: '', summary: 'Add your measurements to check the fit.' };
  }

  const target = BAND_ORDER.indexOf(PREFERRED_BAND[preference]);
  const offsets = dimensions.map((d) => BAND_ORDER.indexOf(d.band) - target);
  const tightest = Math.min(...offsets);
  const loosest = Math.max(...offsets);
  const tooTight = dimensions.some((d) => d.band === 'too tight');

  // Tight beats loose: you can belt a loose piece, you can't wear one that won't close.
  const verdict = tooTight || tightest <= -2 ? 'tight' : loosest >= 2 ? 'loose' : 'fits';
  const worst = Math.max(Math.abs(tightest), Math.abs(loosest)) + (tooTight ? 1 : 0);
  const score = Math.max(0, 100 - worst * 30);

  const parts = dimensions.map((d) => `${d.band} at the ${d.part} (${d.ease > 0 ? '+' : ''}${d.ease} cm)`);
  const details = `${parts.join(', ')}.`.replace(/^./, (c) => c.toUpperCase());
  const lead = { fits: `Good ${preference} fit`, tight: 'Likely too tight', loose: 'Roomier than you like' }[verdict];
  return { verdict, score, dimensions, length, details, summary: `${lead}: ${parts.join(', ')}.` };
}
