// Following a measurement: new files of the watched folder, and open files that are written again.
import { call } from './api.js';
import { S, emit, reloadFile, followFinalFile } from './state.js';
import { toast, basename } from './util.js';
import { requestPeeks, groupFiles, allFiles } from './library.js';
import { runName } from './names.js';
import { runFit } from './analyze.js';
import { forgetPreview } from './previews.js';

const TRIES = 5, waiting = {}; // path -> { mtime, tries }: seen changed, not yet read
const refits = (f) => S.settings.auto_refit !== false && !f.fitting;
const refit = async (f) => { try { await runFit(f, { recordUndo: false }); } catch { /* listed with the errors; the fit stays marked as old */ } };
const groupsOf = (l) => (l?.groups || []).map((g) => `${g.path}:${g.files.length}:${g.end}`).join('|');

async function lookAtFolder() {
  const lib = S.library, listing = await call('list_dir', { path: lib.folder }, { quiet: true }), seen = lib.seen[listing.path] ||= {};
  const fresh = listing.files.filter((f) => !(f.path in seen)), changed = listing.files.filter((f) => f.path in seen && seen[f.path] !== f.mtime), steps = groupsOf(lib.listing) !== groupsOf(listing);
  for (const f of [...fresh, ...changed]) { seen[f.path] = f.mtime; delete lib.peeks[f.path]; forgetPreview(f.path); }
  fresh.forEach((f) => { lib.newSince[f.path] = true; });
  // A file saved again keeps the start it had until it is read again.
  const before = lib.listing?.path === listing.path ? new Map(allFiles(lib.listing).map((f) => [f.path, f.started])) : new Map();
  allFiles(listing).forEach((f) => { f.started = f.started ?? before.get(f.path); });
  lib.listing = listing;
  if (steps) requestPeeks(groupFiles(listing).map((f) => f.path));
  if (fresh.length || changed.length) requestPeeks([...fresh, ...changed].map((f) => f.path));
  if (fresh.length) toast(fresh.length > 1 ? `${fresh.length} new runs` : `New run: ${runName(fresh[0].path)}`);
  if (steps || fresh.length || changed.length) emit('runs');
}
async function lookAtOpenFile(p, mtime) {
  const f = S.files[p];
  if (!f) return;
  if (!mtime) { // a finished run deletes its checkpoint: go over to the final file
    const final = await followFinalFile(f).catch(() => null), g = final && S.files[final];
    if (g === f && f.fitStale && refits(f)) await refit(f);
    return;
  }
  if (!f.mtime) { f.mtime = mtime; return; }
  if (mtime === f.mtime) { delete waiting[p]; return; }
  // MATLAB may still be writing: read it only once the time stamp has held for one whole round.
  const w = waiting[p];
  if (!w || w.mtime !== mtime) { waiting[p] = { mtime, tries: 0 }; return; }
  try { await reloadFile(f); } catch { if (++w.tries >= TRIES) { delete waiting[p]; f.mtime = mtime; } return; } // half written or locked: keep the old data and try again
  delete waiting[p]; f.mtime = mtime; forgetPreview(p);
  toast(`${runName(p, f.info)} has new iterations`, 'ok');
  if (!f.fit[f.detector]) return;
  f.fitStale = true; // the shown fit describes the earlier contents until it is run again
  if (refits(f)) await refit(f);
  if (f.plan?.view?.auto) import('./planning.js').then((m) => m.runConvergence(f, { quiet: true }));
  emit();
}
export async function watchTick() {
  if (!S.library.watching) return;
  try {
    if (S.library.folder) await lookAtFolder();
    const paths = Object.keys(S.files);
    if (paths.length) { const now = await call('stat', { paths }, { quiet: true }); for (const p of paths) await lookAtOpenFile(p, now[p]); }
  } catch { /* the folder is away for the moment */ }
}
