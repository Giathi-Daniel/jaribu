/**
 * Fit check: compares a garment's real (flat) measurements with the shopper's body.
 * Pure and dependency-free so it runs in the browser, where body measurements stay.
 *
 * Ease = garment circumference − body circumference. Flat measurements are doubled.
 * The result is an outcome with reasons, never a percentage: there is no measured
 * accuracy behind a number, so we don't show one.
 */

export const CATEGORIES = Object.freeze(['top', 'dress', 'jacket', 'trousers', 'skirt']);
export const PREFERENCES = Object.freeze(['fitted', 'regular', 'relaxed']);
export const STRETCH = Object.freeze(['none', 'some', 'high']);
export const ADJUSTABLE = Object.freeze(['none', 'wrap', 'elastic', 'drawstring', 'belt']);

export const OUTCOME_LABEL = Object.freeze({
  likely: 'Likely fit',
  snug: 'Potentially snug',
  roomy: 'Roomier than you like',
  unlikely: 'Unlikely to fit',
  unknown: 'Not enough information',
});

/** Sort order for fit-first browsing: best first, unknown before pieces that won't fit. */
export const OUTCOME_RANK = Object.freeze({ likely: 0, snug: 1, roomy: 2, unknown: 3, unlikely: 4 });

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
const BAND_ORDER = BANDS.map(([, label]) => label);

/** How much a garment can give, in cm of circumference. Conservative on purpose. */
const STRETCH_GIVE = { none: 0, some: 4, high: 8 };
const ADJUST_GIVE = 6;
/** Which body parts each closure adjusts. */
const ADJUSTS = { wrap: ['chest', 'waist'], elastic: ['waist'], drawstring: ['waist'], belt: ['waist'] };

/** Which body dimensions matter for each category, and which flat measurement maps to them. */
const DIMENSIONS = {
  top: [['chest', 'pitToPit'], ['waist', 'waistFlat']], // waist only when measured: corsets, fitted tops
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

const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');

/**
 * @param {{category:string, pitToPit?:number, waistFlat?:number, hipsFlat?:number, length?:number, stretch?:string, adjustable?:string}} garment
 * @param {{chest?:number, waist?:number, hips?:number, height?:number, preference?:string}} body
 * @returns {{outcome:'likely'|'snug'|'roomy'|'unlikely'|'unknown', label:string, dimensions:object[], missing:string[], length:string|null, details:string, summary:string}}
 */
export function checkFit(garment, body) {
  const preference = PREFERENCES.includes(body.preference) ? body.preference : 'regular';
  const stretch = STRETCH.includes(garment.stretch) ? garment.stretch : 'none';
  const adjusts = ADJUSTS[garment.adjustable] ?? [];
  const target = BAND_ORDER.indexOf(preference);
  const wanted = DIMENSIONS[garment.category] ?? [];

  const dimensions = wanted
    .filter(([part, flat]) => garment[flat] > 0 && body[part] > 0)
    .map(([part, flat]) => {
      const ease = Math.round(garment[flat] * 2 - body[part]);
      const adjustable = adjusts.includes(part);
      const give = STRETCH_GIVE[stretch] + (adjustable ? ADJUST_GIVE : 0);
      const band = bandFor(ease, garment.category);
      const effective = bandFor(ease + give, garment.category);
      return {
        part,
        ease,
        band,
        adjustable,
        eased: give > 0 && effective !== band && BAND_ORDER.indexOf(band) < target,
        tight: BAND_ORDER.indexOf(effective) - target,
        // An adjustable part cinches in, so room there is not a problem.
        loose: adjustable ? 0 : BAND_ORDER.indexOf(band) - target,
        wontClose: effective === 'too tight',
      };
    });
  // Parts the seller measured that the shopper hasn't given yet.
  const missing = wanted.filter(([part, flat]) => garment[flat] > 0 && !(body[part] > 0)).map(([part]) => part);

  const length = lengthNote(garment.category, garment.length, body.height);
  if (!dimensions.length) {
    const summary = 'Add your measurements to check the fit.';
    return { outcome: 'unknown', label: OUTCOME_LABEL.unknown, dimensions, missing, length, details: '', summary };
  }

  const outcome = dimensions.some((d) => d.wontClose)
    ? 'unlikely'
    : dimensions.some((d) => d.tight <= -2 || (d.eased && d.band === 'too tight'))
      ? 'snug'
      : dimensions.some((d) => d.loose >= 2)
        ? 'roomy'
        : 'likely';

  // Describe the garment, not the body. A part that only fits because it gives says so.
  const parts = dimensions.map((d) => {
    const how = d.eased ? (d.adjustable ? 'adjusts to fit' : 'fits with stretch') : d.band;
    return `${how} at the ${d.part} (${signed(d.ease)} cm)`;
  });
  const details = `${parts.join(', ')}.`.replace(/^./, (c) => c.toUpperCase());
  const label = OUTCOME_LABEL[outcome];
  return { outcome, label, dimensions, missing, length, details, summary: `${label}: ${parts.join(', ')}.` };
}
