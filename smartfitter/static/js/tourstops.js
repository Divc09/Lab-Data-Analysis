// The stops of the tour: where the light falls, what is said, and what has to be open for it. Words in [brackets] are keys.
// attempt: [what to try, does it for you, is it done?]
import { call } from './api.js';
import { S, emit, active } from './state.js';
import { setUi } from './layout.js';
import { allFiles, openPath, setCompared } from './library.js';
import { openTool } from './side.js';
import { runFit } from './fitting.js';
import { findSpots } from './tool_map.js';
import { openFinder } from './finder.js';
import { nowKeys } from './keys.js';
import { fitAllSeries } from './seriescontrol.js';
import { fitAll as fitDay, folderFiles } from './dayset.js';
import { choose } from './stackset.js';
import { addPlots } from './figureset.js';

export const CHAPTERS = [['window', 'The window'], ['fit', 'Fitting'], ['maps', 'Maps'], ['compare', 'Comparing runs'], ['folders', 'Whole days and folders'], ['yours', 'Make it yours'], ['save', 'Saving']];
export const practiceFolder = async () => (await call('tour_examples', {}, { label: 'Preparing practice runs' })).folder;

const runs = (word) => allFiles().filter((f) => f.name.includes(`_${word}_`)).map((f) => f.path).toSorted();
const later = (ms) => new Promise((go) => setTimeout(go, ms));
const fitted = (f = active()) => !!f?.fit?.[f.detector];
async function open(word, { fit = false, tool = '' } = {}) {
  const p = runs(word)[0]; S.libCollapsed = innerWidth < 1120 ? true : null;
  if (S.primary !== p) { S.overlays = []; await openPath(p); }
  S.view = 'analyze'; S.editor.open = false;
  if (fit && !fitted()) await runFit(active(), { quiet: true, recordUndo: false });
  if (tool) openTool(tool); else emit();
}
const page = async (view) => { S.view = view; emit(); await later(60); };
const layAll = async () => { for (const p of runs('T1')) if (p !== S.primary && !S.overlays.includes(p)) await setCompared(p, true); };
const tool = (id) => () => document.querySelector(`.inspector [data-tool="${id}"]`)?.closest('.t-card');
const layers = () => JSON.stringify(active()?.layers); let were = '';
const plot = '.main .sheet', closeWindows = async () => { const { closeCustomize } = await import('./customize.js'); closeCustomize(); };
const k = (text) => `[${nowKeys(text).replace(/\+(?!$)/g, ' ')}]`;

export const STOPS = [
  { of: 'window', title: 'Your runs', at: '.runs', go: async () => { await open('T1'); S.libCollapsed = false; emit(); },
    get text() { return 'Every file of a folder, newest first, each with a small picture. Click one to open it, or hold [Space] for a larger look.\nThese twelve are simulated, so try anything.'; } },
  { of: 'window', title: 'Find anything', at: '.top-find', go: () => open('T1'),
    get text() { return `Type a name, a date or a recorded setting: "t1 488>50" lists the T1 runs with more than 50 mW of 488.\n${k('Ctrl+K')} searches every option and command as well.`; } },
  { of: 'window', title: 'The plot', at: plot, go: () => open('T1'),
    get text() { return `Turn the wheel to zoom, double-click for the whole plot, click a point to pin its value. Drag the grips at both ends to choose what is fitted.\nDouble-click a title or an axis to rename it.`; } },
  { of: 'window', title: 'Switch layers on and off', at: '.pc-bar', go: async () => { await open('T1', { fit: true }); were = layers(); },
    text: 'One click shows or hides the data, the fit, error bands, residuals or single iterations.', attempt: ['Click one of the layers.', () => document.querySelector('.pc-layer[data-layer=res]')?.click(), () => layers() !== were], well: 'Click it again to take it back.' },
  { of: 'window', title: 'Pictures of the run', at: '.dock', go: () => open('T1', { fit: true }),
    text: 'Other views of the same run: every iteration, the residuals, where on the map it was taken. Drag a title out and it floats; drag the top edge for more room.' },
  { of: 'window', title: 'The tools', at: '.t-column', go: () => open('T1', { fit: true }),
    text: 'One icon for each thing you can do with this run. They change with the kind of run. Drag them into your own order, or right-click one to put it away. [Alt 1] to [Alt 8] open them in order.' },

  { of: 'fit', title: 'Fit a curve', at: tool('model'), go: () => open('Rabi', { tool: 'model' }),
    get text() { return 'The kind of run is read from its saved settings, and the matching curve is already chosen. After the fit, the small pictures show how the other curves do on the same points.'; },
    get attempt() { return [`Press Fit, or ${k('Ctrl+F')}.`, () => runFit(active()), () => fitted()]; }, well: 'Fitted. The curve is on the plot.' },
  { of: 'fit', title: 'The result', at: '.inspector .rc', go: () => open('Rabi', { fit: true, tool: 'model' }),
    text: 'The number you came for, its uncertainty (one standard error), and how many more iterations would make it better. Two buttons copy it, ready for slides or your notebook.' },
  { of: 'fit', title: 'Can it be trusted?', at: tool('checks'), go: () => open('Rabi', { fit: true, tool: 'checks' }),
    text: 'Checks looks at what usually goes wrong: too few points in a period, a start value that decides the answer, drift between iterations. Each says what to do about it.' },
  { of: 'fit', title: 'Look into the iterations', at: tool('iters'), go: () => open('Rabi', { fit: true, tool: 'iters' }),
    text: 'Leave out a bad iteration, fit each one alone, or watch a value drift over the run.' },
  { of: 'fit', title: 'Bin, smooth, cut', at: tool('process'), go: () => open('Rabi', { fit: true, tool: 'process' }),
    get text() { return `Everything here can be taken back with ${k('Ctrl+Z')}. The file on the disk is never changed.`; } },

  { of: 'maps', title: 'Maps', at: plot, go: () => open('XYScan', { tool: 'map' }),
    text: 'Click anywhere: the cuts beside and below the map follow. The buttons under it choose which cuts are taken, also along any line you draw. A map always keeps its true proportions.' },
  { of: 'maps', title: 'Find the bright spots', at: tool('spots'), go: () => open('XYScan', { tool: 'spots' }),
    text: 'Each spot gets a fitted position, width and brightness, and an outline on the map.', attempt: ['Press Find.', () => findSpots(active()), () => { const f = active(); return !f?.spotBusy && !!document.querySelector('.inspector [data-tool="spots"] .u-table'); }], well: 'Found. Click a row to see it on the map.' },
  { of: 'maps', title: 'Several maps as one', at: plot, go: async () => { await open('XYScan'); await page('stack'); if (!S.stack.stack) { choose(runs('XYScan')); await later(900); } },
    text: 'Stacks takes maps at several heights and follows a spot through them: how it moves, where it is sharpest, how fast the sample drifts.' },

  { of: 'compare', title: 'Lay runs over each other', at: ['.runs', plot], go: async () => { await open('T1', { fit: true, tool: 'compare' }); S.libCollapsed = false; emit(); },
    text: 'Drag a run from the list onto the plot, or press the + in its row.', attempt: ['Add another T1 run.', () => setCompared(runs('T1')[1], true), () => S.overlays.length > 0], well: 'Two runs on one plot.' },
  { of: 'compare', title: 'What changed between them', at: '.center', go: async () => { await open('T1', { fit: true }); await layAll(); await page('compare'); for (let i = 0; i < 40 && S.compare.set.length < 4; i++) await later(50); await fitAllSeries(active(), { left: true }); },
    text: 'The Compare page fits all of them and plots any value below against the time or a setting that differs. Click a point there to leave it out of the average. Shared fits are on the right.' },

  { of: 'folders', title: 'A day at a glance', at: ['.center', '.inspector .rc'], go: async () => { await page('day'); },
    text: 'Everything measured on one day, when it ran and what came out.', attempt: ['Press the Fit button at the top right.', () => fitDay(folderFiles()), () => ['T1', 'Rabi', 'ODMR'].flatMap(runs).every((p) => S.files[p] && fitted(S.files[p]))], well: 'Every run of the day has its value.' },
  { of: 'folders', title: 'Keep the good, leave out the bad', at: '.runs', go: async () => { await open('T1'); S.libCollapsed = false; emit(); },
    text: 'With the pointer on a run: [S] gives it a star, [X] leaves it out of averages and trends, [R] writes a remark. You can search for all three, and the start page keeps your starred runs.' },
  { of: 'folders', title: 'A page of plots', at: plot, go: async () => { await open('T1', { fit: true }); if (!S.figure.panels.length) await addPlots([runs('T1')[0], runs('Rabi')[0], runs('ODMR')[0], runs('XYScan')[2]]); await page('figure'); },
    text: 'Put several plots on one slide or paper figure at its true size. Drag them around, change their size at the corner, and save as SVG, PNG or PDF.' },
  { of: 'folders', title: 'Follow a particle search', at: '[data-page=autofind]', go: () => page('autofind'),
    text: 'AutoFind reads the log of an automatic search and shows where it looked, which particles it kept, and why it turned the others down. The practice folder has no search in it.' },
  { of: 'folders', title: 'Fit a whole folder', at: plot, go: () => page('batch'),
    text: 'Batch fits hundreds of runs, marks those worth a look and writes one table with every value.' },

  { of: 'yours', title: 'Colours, layout, everything', at: '.is-customize', go: async () => { await open('T1', { fit: true }); (await import('./customize.js')).openCustomize('theme'); await later(120); }, leave: closeWindows,
    text: 'Pick a theme or mix your own. The other parts hold the sides, sizes and motion of the window, how the runs are listed, how plots are drawn, and the shortcuts. It all applies at once.' },
  { of: 'yours', title: 'Hide what you do not need', at: '.top .panes', go: () => open('T1', { fit: true }), leave: () => setUi({ showLib: true, showTools: true, showDock: true }),
    get text() { return `These three hide the runs, the pictures and the tools. ${k('Ctrl+.')} leaves nothing but the plot, and brings it all back. Every edge between two parts can be dragged.`; } },

  { of: 'save', title: 'Save what you have', at: tool('export'), go: () => open('T1', { fit: true, tool: 'export' }),
    get text() { return `Figures, the fitted values and the data behind them, as files or straight to the clipboard. ${k('Ctrl+S')} does it with your usual choices.`; } },
  { of: 'save', title: 'Go on another day', at: '[data-pop=main]', go: () => open('T1', { fit: true }),
    get text() { return `A session keeps the open runs, the fits and the figure page: ${k('Ctrl+Shift+S')} saves one. It stands in this menu, with the shortcuts and this tour.`; } },
];
