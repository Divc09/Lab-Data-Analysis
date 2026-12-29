// Reversible UI screening, not a test of emitter identity, single NV or physical quality.
// Keep thresholds separate from the detection threshold passed to the fitter.
export const DEFAULT_SPOT_QUALITY = Object.freeze({ minSnr: 5, minR2: 0.9, showFlagged: false });
export function qualityOptions(f) {
  const o = f.map?.spotQuality || {};
  return {
    minSnr: Number.isFinite(o.minSnr) && o.minSnr >= 0 ? o.minSnr : DEFAULT_SPOT_QUALITY.minSnr,
    minR2: Number.isFinite(o.minR2) && o.minR2 >= 0 && o.minR2 <= 1 ? o.minR2 : DEFAULT_SPOT_QUALITY.minR2,
    showFlagged: o.showFlagged === true,
  };
}
export function assessSpot(s, o = DEFAULT_SPOT_QUALITY) {
  const reasons = [];
  if (s.fit_success !== true) reasons.push('Fit did not converge or success is not known');
  if (!Number.isFinite(s.snr) || s.snr < o.minSnr) reasons.push('SNR below limit or unknown');
  if (!Number.isFinite(s.r_squared) || s.r_squared < o.minR2) reasons.push('R² below limit or unknown');
  if (![s.center_x, s.center_y, s.fwhm_major, s.fwhm_minor, s.angle_deg].every(Number.isFinite) || !(s.fwhm_major > 0 && s.fwhm_minor > 0)) reasons.push('Invalid centre or width');
  if (![s.center_x_err, s.center_y_err].every((v) => Number.isFinite(v) && v >= 0)) reasons.push('Centre uncertainty unavailable');
  if (s.warning) reasons.push(s.warning);
  return { accepted: reasons.length === 0, reasons };
}
export function candidateSpots(f, det) {
  const removed = new Set(f.spotRemoved?.[det] || []);
  return (f.spots?.[det]?.spots || []).filter((s) => !removed.has(s.spot_id));
}
export function acceptedSpots(f, det) {
  const o = qualityOptions(f);
  return candidateSpots(f, det).filter((s) => assessSpot(s, o).accepted);
}
// Saved files hold every candidate that was not removed by hand, shown on the map or not, each marked accepted or flagged.
export function savedSpots(f, det) {
  return candidateSpots(f, det).map((s) => ({ ...s, ...spotQualityFields(f, s) }));
}
export function shownSpots(f, det) {
  return qualityOptions(f).showFlagged ? candidateSpots(f, det) : acceptedSpots(f, det);
}
export function spotSummary(f, dets = [f.detector]) {
  const searched = dets.filter((d) => !!f.spots?.[d]);
  let candidates = 0, accepted = 0, removed = 0, skipped = 0;
  for (const d of searched) {
    const res = f.spots[d], available = candidateSpots(f, d);
    candidates += (res.spots || []).length;
    accepted += acceptedSpots(f, d).length;
    removed += (res.spots || []).length - available.length;
    skipped += Number.isFinite(res.skipped) ? res.skipped : 0;
  }
  return { searched: searched.length, candidates, accepted, removed, flagged: candidates - accepted - removed, skipped };
}

// Use identical provenance fields in CSV and JSON exports, for accepted and flagged candidates.
export function spotQualityFields(f, s) {
  const o = qualityOptions(f), q = assessSpot(s, o);
  return { quality_screen: q.accepted ? 'accepted' : 'flagged candidate',
    quality_reasons: q.reasons.join('; '), quality_min_snr: o.minSnr, quality_min_r2: o.minR2 };
}
