// Presentation labels shared by the list and title, without coupling the plot to a DOM module.
import { S } from './state.js';
import { runName, distinguishRunLabels } from './names.js';
import { basename } from './util.js';
export const runInfo = p => S.files[p]?.info || S.library.peeks[p] || {};
export const rawRunLabel = (p, info = runInfo(p)) => S.ui?.fileNames === 'file' ? basename(p).replace(/\.mat$/i, '') : runName(p, info);
export function runLabelMap() {
  const listing = S.library.listing;
  const listed = [...(listing?.files || []), ...(listing?.groups || []).flatMap(g => g.files || [])];
  const paths = [...new Set([...listed.map(f => f.path), ...Object.keys(S.files), ...(S.library.extra || [])])];
  const items = paths.map(path => ({ path, info: runInfo(path), label: rawRunLabel(path) }));
  const labels = distinguishRunLabels(items);
  return new Map(paths.map((p, i) => [p, labels[i]]));
}
export const titleRunLabel = (p, info) => runLabelMap().get(p) || rawRunLabel(p, info);
