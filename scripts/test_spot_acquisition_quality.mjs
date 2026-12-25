import test from 'node:test';
import assert from 'node:assert/strict';
import { assessSpot, qualityOptions, spotSummary, acceptedSpots, shownSpots, spotQualityFields } from '../smartfitter/static/js/spotquality.js';
import { acquisitionQuality, acquisitionRows, acquisitionWarning } from '../smartfitter/static/js/acquisitionquality.js';
globalThis.Element = class { append() {} };
const { visibleSpots } = await import('../smartfitter/static/js/plot2d.js');
const good = { spot_id: 1, fit_success: true, snr: 6, r_squared: 0.91, center_x: 0, center_y: 0, center_x_err: 0.02, center_y_err: 0.01, fwhm_major: 2, fwhm_minor: 1, angle_deg: 0, warning: '' };
const bad = (id, patch) => ({ ...good, spot_id: id, ...patch });
const make = () => ({
  detector: 'D1', info: { detectors: ['D1', 'D2'] },
  spots: { D1: { spots: [good, bad(2, { snr: 3.2 }), bad(3, { warning: 'centre at the edge' }), bad(4, { r_squared: 0.8 }), bad(5, { fit_success: false }), bad(6, { center_y_err: null })], skipped: 3 }, D2: { spots: [{ ...good, spot_id: 10 }] } },
  map: {}, spotRemoved: {},
});
test('default quality screen distinguishes candidate count, accepted fits, warnings, and fitter limit', () => {
  const f = make();
  assert.deepEqual(spotSummary(f), { searched: 1, candidates: 6, accepted: 1, removed: 0, flagged: 5, skipped: 3 });
  assert.deepEqual(visibleSpots(f, 'D1').map(s => s.spot_id), [1]);
  assert.deepEqual(spotSummary(f, f.info.detectors), { searched: 2, candidates: 7, accepted: 2, removed: 0, flagged: 5, skipped: 3 });
  for (const s of f.spots.D1.spots.slice(1)) assert.ok(assessSpot(s).reasons.length);
});
test('lower thresholds and show flagged are reversible; manual hiding independent of fit screen', () => {
  const f = make();
  f.map.spotQuality = { minSnr: 3, minR2: .8, showFlagged: true };
  assert.deepEqual(acceptedSpots(f, 'D1').map(s => s.spot_id), [1, 2, 4]);
  assert.equal(shownSpots(f, 'D1').length, 6);
  assert.equal(spotQualityFields(f, f.spots.D1.spots[2]).quality_screen, 'flagged candidate');
  assert.match(spotQualityFields(f, f.spots.D1.spots[2]).quality_reasons, /edge/);
  assert.equal(spotQualityFields(f, f.spots.D1.spots[1]).quality_min_snr, 3);
  f.spotRemoved.D1 = [1, 3];
  assert.deepEqual(spotSummary(f), { searched: 1, candidates: 6, accepted: 2, removed: 2, flagged: 2, skipped: 3 });
  f.map.spotQuality = {};
  assert.equal(visibleSpots(f, 'D1').length, 0);
  assert.equal(f.spots.D1.spots.length, 6);
});
test('missing or corrupt values are never accepted; old sessions use documented defaults', () => {
  for (const patch of [{ fit_success: undefined }, { snr: null }, { r_squared: NaN }, { fwhm_major: 0 }, { angle_deg: null }, { center_x: null }]) {
    assert.equal(assessSpot({ ...good, ...patch }).accepted, false);
  }
  assert.deepEqual(qualityOptions({ map: { spotQuality: { minSnr: -1, minR2: NaN } } }), qualityOptions({}));
});
test('acquisition counts distinguish zero-valued pixels, repeats, missing values and active detector metadata', () => {
  const f = { path: 'D:/synthetic/run__checkpoint2.mat', detector: 'D2', info: { metadata: { acquired_raw_points: 999 } },
    data: { D2: { map: { x: [1,2,3], y: [1,2], z: { value: [[0, null, 1], [2, null, 3]], reference: [[0, 4, 1], [2, null, 3]] } },
      info: { metadata: { acquired_raw_points: 12, retried_raw_points: 2, successful_retry_count: 3, completed_iterations: 2, target_iterations: 4, checkpoint_count: 2, has_partial_iteration: true } } } }, map: { source: 'value' } };
  const q = acquisitionQuality(f);
  assert.deepEqual([q.pixelsFinite,q.pixelsExpected,q.missing,q.raw,q.retried,q.retries], [4,6,2,12,2,3]);
  assert.match(acquisitionWarning(q), /Checkpoint/);
  assert.match(acquisitionWarning(q), /partial iteration/);
  assert.match(acquisitionWarning(q), /2 of 6/);
  assert.match(acquisitionWarning(q), /2 of 4/);
  assert.match(acquisitionWarning(q), /2 raw points/);
  assert.equal(acquisitionRows(q).find(r => r[0] === 'Acquired raw points')[1], '12');
  f.map.source = 'reference';
  assert.equal(acquisitionQuality(f).pixelsFinite, 5);
});
test('absent evidence is not silently turned into zero counts or a complete run', () => {
  const q = acquisitionQuality({ detector: 'D1', info: { metadata: {} } });
  assert.equal(q.raw, null); assert.equal(q.missing, null);
  assert.equal(acquisitionRows(q).find(r => r[0] === 'Retried raw points')[1], 'Not recorded');
  const bad = acquisitionQuality({ detector: 'D1', info: { metadata: { run_status: 'aborted', acquisition_error_message: 'Synthetic failure', acquired_raw_points: 0 } } });
  assert.match(acquisitionWarning(bad), /Synthetic failure/);
  assert.equal(bad.raw, 0);
});
