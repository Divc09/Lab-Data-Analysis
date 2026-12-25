import test from 'node:test';
import assert from 'node:assert/strict';
import { distinguishRunLabels } from '../smartfitter/static/js/names.js';
globalThis.Element = class { append() {} };
const { runLabelMap, titleRunLabel } = await import('../smartfitter/static/js/runlabels.js');
import { mapPaneVisibility } from '../smartfitter/static/js/maplayout.js';
const { S } = await import('../smartfitter/static/js/state.js');
const { syncMapRoom, toggleMapFocus, mapFocusActive, effectivePanes, leaveMapFocus, toggleCompactPictures, readUi } = await import('../smartfitter/static/js/layout.js');
const item = (path, info = {}, label = 'Echo') => ({path, info, label});
test('duplicate display names across folders remain distinct even with the same leaf folder and exact time', () => {
  const started = 1760000000;
  const entries = [
    item('D:\\first\\data\\1201_1200_Echo.mat', {started}),
    item('D:\\second\\data\\1201_1200_Echo.mat', {started}),
    item('D:\\other\\data\\Other.mat', {}, 'Unique'),
  ];
  const labels = distinguishRunLabels(entries);
  assert.match(labels[0], /first\/data/);
  assert.match(labels[1], /second\/data/);
  assert.equal(labels[2], 'Unique');
  assert.equal(new Set(labels).size, 3);
  assert.deepEqual(entries.map(e => e.label), ['Echo','Echo','Unique']);
});
test('same-folder same-readable-name runs use acquisition time; coincident starts use original filenames', () => {
  const entries = [
    item('D:\\data\\1201_1200_Echo.mat'),
    item('D:\\data\\1201_1201_Echo.mat'),
    item('D:\\data\\1201_1200_OtherEcho.mat'),
  ];
  const labels = distinguishRunLabels(entries);
  assert.equal(new Set(labels).size, 3);
  assert.match(labels[1], /12-01 12:01/);
  assert.match(labels[0], /1201_1200_Echo/);
  assert.match(labels[2], /1201_1200_OtherEcho/);
});
test('checkpoint numbers stay visible without modifying the path or run identity', () => {
  const info = {started:1760000000, mark_identity:'same-run'};
  const entries = [item('/data/Echo.mat',info), item('/data/Echo__checkpoint.mat',info), item('/data/Echo__checkpoint2.mat',info)];
  const labels = distinguishRunLabels(entries);
  assert.equal(new Set(labels).size, 3);
  assert.match(labels[1], /checkpoint/);
  assert.match(labels[2], /checkpoint 2/);
  assert.equal(info.mark_identity, 'same-run');
  assert.deepEqual(distinguishRunLabels([entries[0], entries[0]]), ['Echo','Echo']);
});
test('run label index covers open files outside current folder in both naming modes', () => {
  const before = {files:S.files, library:S.library, ui:S.ui};
  try {
    const a = 'D:\\A\\Echo.mat', b = 'D:\\B\\Echo.mat';
    S.files = {[b]:{path:b,info:{type:'SpinEcho'}}};
    S.library = {listing:{files:[{path:a}]}, peeks:{[a]:{type:'SpinEcho'}}, extra:[]};
    for (const fileNames of ['short','file']) {
      S.ui = {...readUi({}),fileNames};
      const labels = runLabelMap();
      assert.notEqual(labels.get(a), labels.get(b));
      assert.match(labels.get(a), /A/); assert.match(titleRunLabel(b), /B/);
    }
  } finally { Object.assign(S,before); }
});
test('compact maps collapse pictures only, focus temporarily hides panels, and non-map pages retain preference', () => {
  const ui={showLib:true,showTools:false,showDock:true};
  assert.deepEqual(mapPaneVisibility(ui,{isMap:true,height:619}),{showLib:true,showTools:false,showDock:false});
  assert.deepEqual(mapPaneVisibility(ui,{isMap:true,height:620}),ui);
  assert.deepEqual(mapPaneVisibility(ui,{isMap:true,height:300,dockOverride:true}),ui);
  assert.deepEqual(mapPaneVisibility(ui,{isMap:true,focus:true,height:900,dockOverride:true}),{showLib:false,showTools:false,showDock:false});
  assert.deepEqual(mapPaneVisibility(ui,{isMap:false,focus:true,height:300}),ui);
  assert.deepEqual(ui,{showLib:true,showTools:false,showDock:true});
});
test('focus is scoped to the active map and leaves saved settings and other pages alone', () => {
  const before={ui:S.ui,view:S.view,primary:S.primary,files:S.files};
  const oldHeight=globalThis.innerHeight;
  try {
    globalThis.innerHeight=500;
    S.ui=readUi({showLib:false,showTools:true,showDock:true});
    S.files={a:{path:'a',info:{dim:'scan2d'}},b:{path:'b',info:{dim:'scan2d'}},curve:{path:'curve',info:{dim:'scan1d'}}};
    S.view='analyze';S.primary='a';syncMapRoom();
    const saved=structuredClone(S.ui);
    assert.equal(toggleCompactPictures(),true); assert.equal(effectivePanes().showDock,true);
    assert.equal(toggleMapFocus(),true); assert.equal(mapFocusActive(),true);
    assert.deepEqual(effectivePanes(),{showLib:false,showTools:false,showDock:false});
    assert.equal(leaveMapFocus(),true); assert.equal(effectivePanes().showDock,true);
    toggleMapFocus(); S.primary='b';syncMapRoom(); assert.equal(mapFocusActive(),false);
    assert.equal(effectivePanes().showDock,false);
    toggleMapFocus(); S.view='compare';syncMapRoom(); assert.equal(mapFocusActive(),false);
    assert.deepEqual(effectivePanes(),{showLib:false,showTools:true,showDock:true});
    assert.deepEqual(S.ui,saved);
  } finally { Object.assign(S,before); globalThis.innerHeight=oldHeight; syncMapRoom(); }
});
