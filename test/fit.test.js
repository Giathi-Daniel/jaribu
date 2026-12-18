import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bandFor, checkFit } from '../shared/fit.js';
import { chestToLetter, labelToLetter, measuredLetter, sizeReport } from '../shared/sizes.js';

describe('size normalisation', () => {
  it('maps labels from different systems to the same letter', () => {
    assert.equal(labelToLetter('womens', 'UK', '12'), 'M');
    assert.equal(labelToLetter('womens', 'US', 8), 'M');
    assert.equal(labelToLetter('womens', 'EU', '40'), 'M');
    assert.equal(labelToLetter('womens', 'LETTER', 'm'), 'M');
  });

  it('returns null for unknown labels instead of guessing', () => {
    assert.equal(labelToLetter('womens', 'UK', '13'), null);
    assert.equal(labelToLetter('womens', 'LETTER', 'XXXL'), null);
    assert.equal(labelToLetter('womens', 'UK', ''), null);
  });

  it('clamps body chest to the ends of the chart', () => {
    assert.equal(chestToLetter('mens', 60), 'XS');
    assert.equal(chestToLetter('mens', 150), 'XXL');
    assert.equal(chestToLetter('mens', 100), 'M');
  });

  it('reads the real size from a flat measurement', () => {
    // 50 cm pit-to-pit → 100 cm garment → ~90 cm body at regular ease → M
    assert.equal(measuredLetter({ audience: 'womens', category: 'top', pitToPit: 50 }), 'M');
    assert.equal(measuredLetter({ audience: 'womens', category: 'trousers', pitToPit: 50 }), null);
  });

  it('flags a vintage label that runs small', () => {
    const report = sizeReport({ audience: 'womens', category: 'top', labelSystem: 'UK', labelSize: '14', pitToPit: 50 });
    assert.equal(report.label, 'L');
    assert.equal(report.measured, 'M');
    assert.equal(report.drift, -1);
    assert.match(report.note, /Label says UK 14, but it measures like a modern M\. It runs small/);
  });

  it('confirms a label that is true to size', () => {
    const report = sizeReport({ audience: 'womens', category: 'top', labelSystem: 'UK', labelSize: '12', pitToPit: 50 });
    assert.equal(report.drift, 0);
    assert.match(report.note, /true to size/);
  });
});

describe('fit check', () => {
  const tee = { category: 'top', pitToPit: 50, length: 66 };

  it('classifies ease into bands, with extra room expected for jackets', () => {
    assert.equal(bandFor(-5, 'top'), 'too tight');
    assert.equal(bandFor(10, 'top'), 'regular');
    assert.equal(bandFor(10, 'jacket'), 'fitted');
  });

  it('says a piece is a likely fit when ease matches the preference', () => {
    const r = checkFit(tee, { chest: 90, height: 168, preference: 'regular' });
    assert.equal(r.outcome, 'likely');
    assert.equal(r.label, 'Likely fit');
    assert.equal('score' in r, false); // no uncalibrated numbers
    assert.equal(r.dimensions[0].band, 'regular');
    assert.equal(r.dimensions[0].ease, 10);
    assert.equal(r.length, 'hits at the hip');
  });

  it('says unlikely when a piece will not close', () => {
    const r = checkFit(tee, { chest: 104 });
    assert.equal(r.outcome, 'unlikely');
    assert.match(r.summary, /too tight at the chest \(−4 cm\)/);
  });

  it('calls a close fit potentially snug rather than a fit', () => {
    assert.equal(checkFit(tee, { chest: 100 }).outcome, 'snug'); // ease 0, wants regular
  });

  it('lets stretch turn a piece that would not close into a snug one', () => {
    const r = checkFit({ ...tee, stretch: 'high' }, { chest: 104 });
    assert.equal(r.outcome, 'snug');
    assert.match(r.details, /Fits with stretch at the chest/);
    assert.equal(checkFit({ ...tee, stretch: 'none' }, { chest: 104 }).outcome, 'unlikely');
  });

  it('treats an adjustable waist as able to take in and let out', () => {
    const skirt = { category: 'skirt', waistFlat: 34 };
    assert.equal(checkFit(skirt, { waist: 72 }).outcome, 'unlikely'); // 68 − 72 = −4
    assert.equal(checkFit({ ...skirt, adjustable: 'elastic' }, { waist: 72 }).outcome, 'snug');
    const big = { category: 'skirt', waistFlat: 50 };
    assert.equal(checkFit(big, { waist: 70, preference: 'fitted' }).outcome, 'roomy');
    assert.equal(checkFit({ ...big, adjustable: 'belt' }, { waist: 70, preference: 'fitted' }).outcome, 'likely');
  });

  it('respects a relaxed preference', () => {
    const roomy = { category: 'top', pitToPit: 56 };
    assert.equal(checkFit(roomy, { chest: 90, preference: 'fitted' }).outcome, 'roomy');
    assert.equal(checkFit(roomy, { chest: 90, preference: 'relaxed' }).outcome, 'likely');
  });

  it('judges a dress by its tightest dimension', () => {
    const dress = { category: 'dress', pitToPit: 48, waistFlat: 34, hipsFlat: 50 };
    const r = checkFit(dress, { chest: 88, waist: 74, hips: 98 });
    assert.equal(r.outcome, 'unlikely'); // waist: 68 − 74 = −6
    assert.equal(r.dimensions.length, 3);
  });

  it('lists parts it could not compare', () => {
    const dress = { category: 'dress', pitToPit: 48, waistFlat: 34, hipsFlat: 50 };
    assert.deepEqual(checkFit(dress, { chest: 88 }).missing, ['waist', 'hips']);
  });

  it('asks for measurements rather than guessing', () => {
    const r = checkFit(tee, {});
    assert.equal(r.outcome, 'unknown');
    assert.equal(r.label, 'Not enough information');
  });

  it('falls back to regular for an unknown preference', () => {
    assert.equal(checkFit(tee, { chest: 90, preference: 'baggy' }).outcome, 'likely');
  });
});

describe('fitted tops', () => {
  const corset = { category: 'top', pitToPit: 43, waistFlat: 34, stretch: 'none' };
  it('checks the waist of a top when the seller measured it', () => {
    const r = checkFit(corset, { chest: 84, waist: 72, preference: 'fitted' });
    assert.equal(r.dimensions.length, 2);
    assert.equal(r.outcome, 'unlikely'); // waist 68 − 72 = −4
  });
  it('does not ask for a waist the seller did not measure', () => {
    assert.deepEqual(checkFit({ category: 'top', pitToPit: 51 }, { chest: 92 }).missing, []);
  });
});
