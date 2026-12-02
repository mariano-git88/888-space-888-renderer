import test from 'node:test';
import assert from 'node:assert/strict';
import { runStudioTimer, safeSummary } from './worker.mjs';

const token = 'a'.repeat(64);
const receipt = { version: 'studio-release-v1', cycleKey: '2026-12-02T18:00', status: 'completed', phase: 'complete', outcome: 'no_unpublished_released_work', modelCalls: 0, updatedAt: 1796237000000 };
test('one empty trigger followed by persisted readback, no content or token in report', async () => {
  const methods = [];
  const report = await runStudioTimer({ token, fetchImpl: async (url, options) => {
    assert.equal(url, 'https://www.888space888.com/api/studio/consult');
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    assert.equal(options.redirect, 'error'); assert.equal(options.body, undefined);
    methods.push(options.method);
    return Response.json(options.method === 'POST' ? { ...receipt, decision: { caption: 'PRIVATE' }, token } : { runs: [receipt] });
  }});
  assert.deepEqual(methods, ['POST', 'GET']); assert.equal(report.persisted, true);
  assert.equal(JSON.stringify(report).includes('PRIVATE'), false); assert.equal(JSON.stringify(report).includes(token), false);
});
test('uncertain trigger is never retried', async () => {
  let calls = 0;
  await assert.rejects(runStudioTimer({token, fetchImpl: async () => { calls++; throw Error('secret ' + token); }}), /studio_transport_uncertain/);
  assert.equal(calls, 1);
});
test('status discrepancy is not treated as a verified receipt', async () => {
  await assert.rejects(runStudioTimer({token, fetchImpl: async (_, o) => Response.json(o.method === 'POST' ? receipt : {runs:[{...receipt, outcome:'published'}]})}), /studio_receipt_not_verified/);
});
test('busy does not assert persistence or publication', async () => {
  const r = await runStudioTimer({token, fetchImpl: async () => Response.json({version:'studio-release-v1',status:'busy'})});
  assert.equal(r.persisted, false); assert.equal(r.outcome, undefined);
});
test('invalid token causes no request, arbitrary response labels are rejected', async () => {
  await assert.rejects(runStudioTimer({token:'wrong',fetchImpl:async()=>{throw Error('should not run')}}), /studio_trigger_not_configured/);
  assert.throws(()=>safeSummary({...receipt,outcome:'PRIVATE bearer '+token}),/invalid_studio_receipt/);
});
