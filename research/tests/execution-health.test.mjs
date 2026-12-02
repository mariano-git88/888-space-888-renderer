import test from 'node:test';
import assert from 'node:assert/strict';
import { createExecutionHealth } from '../execution-health.mjs';
import { diagnosticError, outcome } from '../provider-diagnostics.mjs';

function fixture({ failStart=false, failFinish=false }={}) {
  const calls=[],logs=[],rows=[];
  const pool={query:async(sql,params=[])=>{
    calls.push({sql,params});
    if(sql.startsWith('INSERT')) {
      if(failStart)throw Error('private database details');
      rows.push({run_id:params[0],task:params[1],status:'running'});
    }
    if(sql.startsWith('UPDATE')) {
      if(failFinish)throw Error('private database details');
      const row=rows.find(row=>row.run_id===params[0]);
      row.status=params[1];row.outcome=JSON.parse(params[2]);
      return {rowCount:1,rows:[]};
    }
    if(sql.startsWith('SELECT'))return {rows};
    return {rowCount:1,rows:[]};
  }};
  return {health:createExecutionHealth({pool,logger:message=>logs.push(message),uuid:()=> '00000000-0000-4000-8000-000000000001'}),calls,logs,rows};
}

test('attempt is durable before work and result is saved immediately after work',async()=>{
  const {health,calls,rows}=fixture();
  const result=await health.run('research_sources',async()=>{
    assert.equal(rows.length,1);
    assert.equal(rows[0].status,'running');
    assert.equal(calls.at(-1).sql.startsWith('INSERT'),true);
    return outcome('succeeded',{checks:2,successes:2});
  });
  assert.equal(result.status,'succeeded');
  assert.equal(rows[0].status,'succeeded');
  assert.equal(rows[0].outcome.successes,2);
});

test('failed start prevents an unrecorded execution; failed finish remains uncertain',async()=>{
  let called=false;
  const first=fixture({failStart:true});
  const failed=await first.health.run('owned_account',async()=>{called=true;});
  assert.equal(called,false);
  assert.equal(failed.status,'blocked');
  assert.ok(first.logs.includes('gaetano_execution_history_unavailable stage=start'));
  const second=fixture({failFinish:true});
  const unconfirmed=await second.health.run('owned_account',async()=>outcome('succeeded',{checks:1,successes:1}));
  assert.equal(unconfirmed.status,'blocked');
  assert.equal(second.rows[0].status,'running');
  assert.ok(second.logs.every(line=>!line.includes('status=succeeded')));
});

test('callback without evidence cannot be recorded as successful',async()=>{
  const {health,rows}=fixture();
  const result=await health.run('scope_read',async()=>{});
  assert.equal(result.status,'failed');
  assert.equal(rows[0].status,'failed');
});

test('failures are persisted as bounded metadata without error messages or secrets',async()=>{
  const {health,rows,logs}=fixture();
  await health.run('scope_read',async()=>{
    throw Object.assign(diagnosticError('provider_rejected',{httpStatus:400,providerCode:190,providerSubcode:463}),{message:'private token'});
  });
  assert.deepEqual(rows[0].outcome.diagnostics,[{category:'provider_rejected',httpStatus:400,providerCode:190,providerSubcode:463}]);
  assert.ok(!JSON.stringify({rows,logs}).includes('private token'));
});

test('a task already running in this process is not invoked twice',async()=>{
  const {health,rows}=fixture();
  let release,entered;
  const started=new Promise(resolve=>{entered=resolve;});
  const pending=new Promise(resolve=>{release=resolve;});
  const first=health.run('hashtags',async()=>{entered();await pending;return outcome('skipped',{skips:3});});
  await started;
  const second=await health.run('hashtags',async()=>{throw Error('must not run');});
  assert.equal(second.status,'busy');
  assert.equal(rows.length,1);
  release();
  assert.equal((await first).status,'skipped');
});

test('private read has bounded history and explicitly disclaims communication receipts',async()=>{
  const {health,calls}=fixture();
  await health.run('hashtags',async()=>outcome('skipped',{skips:3}));
  const read=await health.read(9000);
  assert.equal(calls.at(-1).params[0],50);
  assert.equal(read.communicationLedger,false);
  assert.equal(read.scope,'read_only_research_execution');
  assert.equal(read.runs[0].status,'skipped');
});
