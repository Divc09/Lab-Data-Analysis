import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.Element = class { append() {} };
const { trendExportRows } = await import('../smartfitter/static/js/compareset.js');
const { samplingComparison } = await import('../smartfitter/static/js/apart.js');

test('trend defaults to counted points; audit preserves exclusions, hidden and missing values', () => {
  const pts=[{p:'good',v:42},{p:'excluded',out:true,v:100},{p:'checkpoint',again:true,v:99},{p:'fail',v:101}];
  const status=p=>p==='fail'?'FAIL':'PASS';
  assert.deepEqual(trendExportRows(pts,null,status).map(q=>q.p),['good']);
  assert.deepEqual(trendExportRows(pts,['excluded'],status),[]);
  const audit=trendExportRows(pts,null,status,{audit:true,ids:['good','excluded','checkpoint','fail','hidden','empty'],hidden:['hidden']});
  assert.equal(audit.length,6);
  assert.equal(audit[0].included,true);
  assert.equal(audit[1].reason,'Left out by hand');
  assert.match(audit[2].reason,/Checkpoint/);
  assert.equal(audit[3].reason,'Failed fit');
  assert.equal(audit[4].reason,'Hidden in comparison');
  assert.match(audit[5].reason,/No plottable value/);
  const selected=trendExportRows(pts,['good','fail'],status,{audit:true});
  assert.equal(selected[3].included,true); // explicit user selection is respected
});

test('same endpoints and count with different interior sample grids do not match', () => {
  const file=(x,proc={bin:1})=>({detector:'detector1',mode:'contrast',info:{x_unit:'ns'},proc,data:{detector1:{raw:{x},proc:{x}}}});
  const rows=samplingComparison([file([0,1,4]),file([0,3,4]),file([0,1,4],{bin:2}),{}]);
  assert.equal(rows[0].rawMatch,'Reference');
  assert.equal(rows[1].rawMatch,'Different grid');
  assert.equal(rows[1].processedMatch,'Different grid');
  assert.equal(rows[2].rawMatch,'Same grid');
  assert.equal(rows[2].processingMatch,'Different processing');
  assert.equal(rows[3].rawMatch,'Unavailable');
});

test('1D acquisition display never treats processed coverage as expected raw repeats', async () => {
  const { acquisitionQuality, acquisitionRows } = await import('../smartfitter/static/js/acquisitionquality.js');
  const q=acquisitionQuality({detector:'d1',data:{d1:{proc:{x:[1,2,3],y:[0,null,10]},
    info:{metadata:{acquired_raw_points:15,retried_raw_points:2,successful_retry_count:3}}}}});
  assert.equal(q.samplesExpected,3);
  assert.equal(q.samplesFinite,2);
  assert.equal(q.samplesMissing,1);
  assert.equal(q.raw,15);
  assert.equal(q.pixelsExpected,null);
  assert.ok(acquisitionRows(q).some(r=>r[0]==='Finite plotted samples' && r[1]==='2 / 3'));
});
