import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnostic, outcome, readProviderJSON } from '../provider-diagnostics.mjs';

test('provider diagnostics retain numeric evidence without response text or credentials', async () => {
  const secret = 'fixture-private-token-do-not-store';
  const fetch = async () => ({ok:false,status:400,json:async()=>({error:{code:10,error_subcode:2018336,is_transient:false,message:secret,type:secret,fbtrace_id:secret,error_data:{token:secret}}})});
  await assert.rejects(readProviderJSON(fetch, 'https://fixture.invalid', {headers:{Authorization:'Bearer '+secret}}), error => {
    assert.deepEqual(diagnostic(error),{category:'provider_rejected',httpStatus:400,providerCode:10,providerSubcode:2018336,transient:false});
    assert.equal(error.code,'meta_request_failed');
    assert.ok(!JSON.stringify(error).includes(secret));
    assert.ok(!String(error).includes(secret));
    return true;
  });
});

test('diagnostic fields are allowlisted and are not coerced from provider strings', () => {
  const value=diagnostic({message:'private',diagnostic:{category:'provider_rejected',httpStatus:999,providerCode:'private',providerSubcode:-1,transient:'private',message:'private'}});
  assert.deepEqual(value,{category:'provider_rejected'});
  assert.deepEqual(diagnostic({code:'authorization_expired',message:'private'}),{category:'authorization_expired'});
  assert.deepEqual(diagnostic(new Error('private')),{category:'internal_failure'});
});

test('transport and timeout diagnoses discard raw errors, URLs and causes', async () => {
  for (const [name,category] of [['TimeoutError','provider_timeout'],['AbortError','provider_timeout'],['TypeError','provider_transport_failed']]) {
    await assert.rejects(readProviderJSON(async()=>{throw Object.assign(new Error('private URL'),{name,cause:{credential:'private'}})},'ignored',{}),error=>{
      assert.deepEqual(diagnostic(error),{category});
      assert.ok(!JSON.stringify(error).includes('private'));
      return true;
    });
  }
});

test('successful body stays available to existing consumers and invalid JSON fails explicitly', async () => {
  const body={data:[{id:'fixture'}]};
  assert.equal(await readProviderJSON(async()=>({ok:true,status:200,json:async()=>body}),'ignored',{}),body);
  await assert.rejects(readProviderJSON(async()=>({ok:true,status:200,json:async()=>{throw Error('private body')}}),'ignored',{}),error=>diagnostic(error).category==='provider_response_invalid');
});

test('operational receipts cannot retain arbitrary diagnostic or outcome fields', () => {
  const record=outcome('partial',{checks:2,successes:1,skips:0,token:'private',diagnostics:[{category:'provider_rejected',httpStatus:403,providerCode:10,message:'private'}]});
  assert.deepEqual(record,{status:'partial',checks:2,successes:1,skips:0,diagnostics:[{category:'provider_rejected',httpStatus:403,providerCode:10}]});
  assert.ok(!JSON.stringify(record).includes('private'));
});
