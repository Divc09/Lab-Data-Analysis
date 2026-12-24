export const BATCH_STATUSES = ['PASS', 'WARN', 'FAIL', 'PLOT_ONLY', 'UNCONVERGED', 'FALLBACK', 'EXCLUDED'];
export const needsBatchRetry = (row) => ['FAIL', 'UNCONVERGED', 'FALLBACK'].includes(row.status);

// Older CSVs may label a plot-only, fallback or unsuccessful fit as PASS.
export function comparableBatchRow(row) {
  return ['PASS', 'WARN'].includes(row.status) && !!row.model && row.model.toLowerCase() !== 'none'
    && !['false', '0'].includes(String(row.success).toLowerCase())
    && !String(row.model_note || '').startsWith('fallback_after_error:');
}

// The fit's headline number for a table cell, from the summary's result columns (absent in older summaries).
export function batchResult(row, show, limit) {
  const n = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
  const value = n(row.value);
  if (!row.result || value === null) return { text: '', value: null };
  const [low, high, low95, high95] = [row.low_68, row.high_68, row.low_95, row.high_95].map(n);
  const ranges = low === null && high === null ? null : [{ low, high }, { low: low95, high: high95 }];
  const line = { label: row.result, value, err: n(row.error), unit: row.unit, ranges };
  return { value, line, text: limit(line) || `${row.result} = ${show(value, line.err, row.unit)}` };
}

export function batchTableText(rows, sep = ',') {
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const quote = (v) => {
    const text = v == null ? '' : String(v);
    return /["\r\n]/.test(text) || text.includes(sep) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [keys.map(quote).join(sep), ...rows.map((r) => keys.map((k) => quote(r[k])).join(sep))].join('\n');
}
