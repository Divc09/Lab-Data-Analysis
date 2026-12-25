// Synthetic regression tests: no actual data files, settings, browser or service.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

globalThis.Element = class { append() {} };
const { S } = await import('../smartfitter/static/js/state.js');
const { markOf, markKey, takeMarks, isOut } = await import('../smartfitter/static/js/marks.js');
const { pathRunKey, runKey } = await import('../smartfitter/static/js/util.js');
const { fitSet, countedPoints } = await import('../smartfitter/static/js/compareset.js');
const a = 'D:/A/Day/run.mat', b = 'D:/B/Day/run.mat', cp = 'D:/A/Day/run__checkpoint2.mat', copy = 'E:/Elsewhere/run.mat';
const identity = `run:${'a'.repeat(64)}`, other = `run:${'b'.repeat(64)}`;
const file = (path, id) => ({ path, info: { mark_identity: id } });
test('separate folders never share legacy fallback marks; checkpoints do', () => {
  S.files = {}; S.library.peeks = {};
  takeMarks({ [pathRunKey(a)]: { mark: 'out', remark: 'only this run', path: a } });
  assert.equal(markKey(a), markKey(cp));
  assert.notEqual(markKey(a), markKey(b));
  assert.equal(isOut(a), true); assert.equal(isOut(cp), true); assert.equal(isOut(b), false);
  assert.notEqual(pathRunKey('/a/Day/run.mat'), pathRunKey('/A/Day/run.mat'));
});
test('recorded copies share marks, unrelated runs at the same start do not, replaced paths do not inherit', () => {
  S.files = { [a]: file(a, identity), [b]: file(b, other), [cp]: file(cp, identity), [copy]: file(copy, identity) };
  takeMarks({ [identity]: { mark: 'out', remark: 'only this acquisition', path: a } });
  assert.equal(markOf(copy).remark, 'only this acquisition');
  assert.equal(isOut(cp), true); assert.equal(isOut(b), false);
  assert.equal(runKey(copy, S.files[copy].info), runKey(cp, S.files[cp].info));
  S.files[a] = file(a, other);
  assert.equal(isOut(a), false);
  assert.equal(isOut(copy), true);
});
test('global fit never silently restores excluded runs or drops a distinct same-name checkpoint', () => {
  S.files = { [a]: file(a), [b]: file(b), [cp]: file(cp) };
  S.compare = { set: [a, b, cp], hidden: [], items: {} };
  takeMarks({ [pathRunKey(a)]: { mark: 'out', path: a }, [pathRunKey(b)]: { mark: 'out', path: b } });
  assert.deepEqual(fitSet(), []);
  takeMarks({ [pathRunKey(a)]: { mark: 'out', path: a } });
  assert.deepEqual(fitSet(), [b]);
  // A different-folder checkpoint is not the final file just because the names match.
  S.compare.set = [a, b.replace('.mat', '_checkpoint.mat')];
  S.files[S.compare.set[1]] = file(S.compare.set[1]);
  takeMarks({}); assert.deepEqual(fitSet(), S.compare.set);
});
test('trend selections cannot bring back globally excluded runs; a failed fit may still be explicitly selected', () => {
  const pts = [{ p: 'out', out: true }, { p: 'fail' }, { p: 'good' }], status = p => p === 'fail' ? 'FAIL' : 'PASS';
  assert.deepEqual(countedPoints(pts, ['out', 'fail'], status), [pts[1]]);
  assert.deepEqual(countedPoints([pts[0]], null, status), []);
  assert.deepEqual(countedPoints(pts, null, status), [pts[2]]);
});
test('global fit entry point refuses fewer than two included runs before requesting any fit', async () => {
  const src = fs.readFileSync(new URL('../smartfitter/static/js/compareset.js', import.meta.url), 'utf8');
  const ctx = vm.createContext({ C: () => ({global: {stale:true}}), fitSet: () => [], toast() {}, emit() {}, call() { throw new Error('must not request fit'); } });
  vm.runInContext(src.slice(src.indexOf('export async function runGlobal'), src.indexOf('export function toggleSel')).replace('export ', '') + '\nglobalThis.runGlobal = runGlobal;', ctx);
  await ctx.runGlobal();
});
