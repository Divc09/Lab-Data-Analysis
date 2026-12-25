// The page before anything is open: the last runs as pictures, the folders they came from, and watching a measurement.
import { S, emit } from './state.js';
import { h, mount, icon, basename, dirname } from './util.js';
import { btn } from './ui.js';
import { picture } from './previews.js';
import { runName, folderName } from './names.js';
import { infoOf, rowTime, requestPeeks, openPath, openFolder, openFilesDialog, chooseFolder, openSessionDialog, favorites, toggleFavorite, watchFolder, watchedFolder } from './library.js';
import { openShortcuts } from './help.js';
import { measuringDays } from './homedays.js';
import { finishedOnly } from './places.js';
import { starredRuns, markOf } from './marks.js';

const enter = (p) => openFolder(p).then(() => { S.view = 'analyze'; S.libCollapsed = false; emit(); }, () => {});
export function renderHome(main) {
  const st = S.settings, recent = (st.recent_files || []).slice(0, 8), fav = favorites(), folders = [...fav, ...(st.recent_folders || []).filter((p) => !fav.includes(p))].slice(0, 9), at = main.querySelector('.home')?.scrollTop || 0;
  const listed = recent.length > 3 ? [] : finishedOnly((S.library.listing?.files || []).toSorted((a, b) => rowTime(b) - rowTime(a)).map((f) => f.path), S.library.peeks).filter((p) => !S.library.peeks[p]?.error && !recent.includes(p)).slice(0, 8), shown = recent.length ? [...recent, ...listed].slice(0, Math.max(5, recent.length)) : listed;
  const unread = recent.filter((p) => /\.mat$/i.test(p) && !S.library.peeks[p] && !S.files[p]); if (unread.length) requestPeeks(unread);
  const starred = starredRuns().slice(0, 12), unseen = starred.filter((p) => !S.library.peeks[p] && !S.files[p]); if (unseen.length) requestPeeks(unseen);
  mount(main, h('div', { class: 'home' }, h('div', { class: 'home-in' },
    h('header', {}, h('h1', {}, recent.length ? 'Pick up where you left off' : listed.length ? `Latest in ${folderName(basename(S.library.folder))}` : 'Open your first run'), h('div', { class: 'u-row' }, btn('Open files', () => openFilesDialog(), { kind: 'main', title: 'Open files (Ctrl+O)' }), btn('Open folder', chooseFolder, { kind: 'line' }), btn('Open session', openSessionDialog, { kind: 'line', title: 'Open session (Ctrl+Alt+O)' }))),
    shown.length ? h('div', { class: 'home-runs' }, shown.map((p) => { const session = /\.json$/i.test(p); return h('button', { type: 'button', title: p, onclick: () => openPath(p) }, session ? h('span', { class: 'u-pic session' }, icon('stack', 34)) : picture(p, 'home'),
      h('b', {}, session ? basename(p).replace(/\.sfsession\.json$/i, '') : runName(p, infoOf(p))), h('small', {}, session ? 'Session' : folderName(basename(dirname(p))))); })) : h('p', { class: 'home-drop' }, 'Drop .mat files or a folder anywhere on this window.'),
    starred.length ? h('section', { class: 'home-stars' }, h('h2', {}, icon('starred', 14), 'Starred'), h('div', {}, starred.map((p) => h('button', { type: 'button', title: [p, markOf(p).remark].filter(Boolean).join('\n'), onclick: () => openPath(p) }, picture(p, 'star'),
      h('span', {}, h('b', {}, runName(p, infoOf(p))), h('small', {}, markOf(p).remark || folderName(basename(dirname(p))))))))) : null,
    h('div', { class: 'home-more' },
      h('div', {}, folders.length || recent.length ? null : h('section', {}, h('h2', {}, 'New here?'), h('p', {}, 'The tour shows every part of the app on twelve simulated runs. You can also open those runs and look around by yourself.'), h('div', { class: 'u-row' }, btn('Take the tour', () => import('./tour.js').then((m) => m.startTour()), { kind: 'line' }), btn('Open the practice runs', () => import('./tour.js').then((m) => m.openPractice())))),
        measuringDays(folders.slice(0, 6)), folders.length ? h('section', {}, h('h2', {}, 'Folders'), folders.map((p) => h('div', { class: 'place' }, h('button', { type: 'button', title: p, onclick: () => enter(p) }, icon('folder', 15), h('span', {}, folderName(basename(p) || p)), h('small', {}, folderName(basename(dirname(p))))), h('button', { type: 'button', class: `u-icon star ${fav.includes(p) ? 'on' : ''}`, title: fav.includes(p) ? 'Remove from favourites' : 'Keep as a favourite', onclick: () => toggleFavorite(p) }, icon(fav.includes(p) ? 'starred' : 'star', 14))))) : null),
      h('section', {}, h('h2', {}, 'While you measure'), h('p', {}, 'Watch the folder MATLAB saves into. New runs appear as they are written, and the open plot follows its checkpoint file.'), h('div', { class: 'u-row' }, btn(`Watch ${folderName(basename(watchedFolder()))}`, () => watchFolder(watchedFolder()), { kind: 'line', title: watchedFolder() }), btn('Another folder…', () => watchFolder())),
        h('h2', {}, 'Good to know'), h('p', {}, 'Drag a run onto the plot to compare it. Drag any panel title out to make it a popup. Press Ctrl+K and type what you want.'), h('div', { class: 'u-row' }, folders.length || recent.length ? btn('Take the tour', () => import('./tour.js').then((m) => m.startTour()), { kind: 'line', title: 'Every part of the app on practice runs' }) : null, btn('All shortcuts', openShortcuts, { title: 'Shortcuts (?)' })))))));
  main.querySelector('.home').scrollTop = at;
}
