// Raw point/retry counts and finite, distinct grid pixels are different denominators.
// A finite map value is not proof that its acquisition or fitted result is physically sound.
const count = (v) => Number.isInteger(v) && v >= 0 ? v : null;
const finite = Number.isFinite;
export function acquisitionQuality(f) {
  const data = f.data?.[f.detector], m = data?.info?.metadata || f.info?.metadata || {};
  const map = data?.map, source = f.map?.source || 'value';
  const z = map?.z?.[source] || map?.z?.value, nx = map?.x?.length, ny = map?.y?.length;
  const grid = nx > 0 && ny > 0 && Array.isArray(z) && z.length === ny && z.every((r) => Array.isArray(r) && r.length === nx);
  const pixelsExpected = grid ? nx * ny : null;
  const pixelsFinite = grid ? z.reduce((n, row) => n + row.filter(finite).length, 0) : null;
  const line = !map && data?.proc, xy = !!line && Array.isArray(line.x) && Array.isArray(line.y) && line.x.length === line.y.length;
  const samplesExpected = xy ? line.x.length : null;
  const samplesFinite = xy ? line.x.reduce((n, x, i) => n + Number(finite(x) && finite(line.y[i])), 0) : null;
  const samplesMissing = xy ? samplesExpected - samplesFinite : null;
  const raw = count(m.acquired_raw_points), retried = count(m.retried_raw_points), retries = count(m.successful_retry_count);
  const completed = count(m.completed_iterations), target = count(m.target_iterations);
  const state = String(m.run_status || m.progress_status || '').toLowerCase();
  const checkpoint = String(m.save_type || '').toLowerCase() === 'checkpoint' || state === 'checkpoint' || /__?checkpoint\d*(?:\.mat)?$/i.test(f.path || '');
  const partialIteration = m.has_partial_iteration === true;
  const partial = !!(m.run_stopped || m.acquisition_error_message || m.acquisition_error_identifier || /abort|interrupt|error|stopp|fail/.test(state));
  const missing = grid ? pixelsExpected - pixelsFinite : null;
  return { pixelsExpected, pixelsFinite, missing, samplesExpected, samplesFinite, samplesMissing, raw, retried, retries, completed, target, checkpoint, partial, state, partialIteration,
    checkpoints: count(m.checkpoint_count), stopReason: m.run_stopped || m.acquisition_error_message || m.acquisition_error_identifier || '',
    known: grid || xy || [raw, retried, retries, completed, target].some((v) => v !== null) || checkpoint || partial || partialIteration || !!state,
  };
}
export function acquisitionRows(q) {
  const n = (v) => v === null ? 'Not recorded' : String(v);
  return [
    q.pixelsExpected === null ? null : ['Finite map pixels', `${q.pixelsFinite} / ${q.pixelsExpected}`, 'Unique cells of the currently displayed grid with finite values; not a raw acquisition or retry count.'],
    q.missing === null ? null : ['Missing/invalid map pixels', n(q.missing), 'Grid cells without a finite displayed value; may include invalid observable values or cells not acquired.'],
    q.samplesExpected === null ? null : ['Finite plotted samples', q.samplesFinite + ' / ' + q.samplesExpected, 'Finite coordinate/value pairs on the processed 1D grid; not planned raw repeats.'],
    q.samplesMissing === null ? null : ['Missing/invalid plotted samples', n(q.samplesMissing), 'The processed grid can exclude points or use bins, so this is not the raw acquisition shortfall.'],
    ['Acquired raw points', n(q.raw), 'Recorded raw acquired cells, including repeats across iterations. Not the number of unique map pixels.'],
    ['Retried raw points', n(q.retried), 'Recorded acquired raw cells that required one or more retries.'],
    ['Retries on acquired points', n(q.retries), 'Recorded retry count for acquired cells; does not count failure-only attempts without acquired data.'],
    q.target === null && q.completed === null ? null : ['Iterations', `${n(q.completed)} / ${n(q.target)}`, 'Completed / target iterations from saved acquisition metadata.'],
    ['Run status', [q.state || 'Not recorded', q.checkpoint && q.state !== 'checkpoint' ? 'checkpoint' : ''].filter(Boolean).join(' · '), q.stopReason],
    q.checkpoints === null ? null : ['Checkpoints written', n(q.checkpoints)],
  ].filter(Boolean);
}
export function acquisitionWarning(q) {
  const problems = [];
  if (q.checkpoint) problems.push('Checkpoint: not a confirmed final run');
  if (q.partialIteration) problems.push('A partial iteration was recorded');
  if (q.partial) problems.push(q.stopReason ? `Acquisition stopped or reported an error: ${q.stopReason}` : 'Acquisition stopped or reported an error');
  if (q.missing > 0) problems.push(`${q.missing} of ${q.pixelsExpected} map pixels are missing or invalid`);
  if (q.samplesMissing > 0) problems.push(q.samplesMissing + ' of ' + q.samplesExpected + ' plotted samples are missing or invalid');
  if (q.completed !== null && q.target !== null && q.completed < q.target) problems.push(`${q.completed} of ${q.target} iterations completed`);
  if (q.retried > 0) problems.push(`${q.retried} raw points required retries`);
  return problems.join('. ');
}
