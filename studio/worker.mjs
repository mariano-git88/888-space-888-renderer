import { pathToFileURL } from 'node:url';

const endpoint = 'https://www.888space888.com/api/studio/consult';
const statuses = new Set(['pending', 'completed', 'blocked', 'failed', 'busy']);
const safeLabel = value => typeof value === 'string' && /^[a-z0-9_:-]{1,100}$/i.test(value) ? value : null;

export function safeSummary(value) {
  if (!value || value.version !== 'studio-release-v1' || !statuses.has(value.status)) throw Error('invalid_studio_receipt');
  const summary = { version: value.version, status: value.status };
  for (const field of ['cycleKey', 'phase', 'outcome']) {
    if (value[field] != null) {
      const label = safeLabel(value[field]);
      if (!label) throw Error('invalid_studio_receipt');
      summary[field] = label;
    }
  }
  if (Number.isSafeInteger(value.modelCalls) && value.modelCalls >= 0) summary.modelCalls = value.modelCalls;
  if (value.error) summary.error = { stage: safeLabel(value.error.stage), code: safeLabel(value.error.code) };
  if (value.status !== 'busy' && (!summary.cycleKey || !summary.phase || !summary.outcome)) throw Error('invalid_studio_receipt');
  return summary;
}

async function request(fetchImpl, token, method) {
  let response;
  try {
    response = await fetchImpl(endpoint, {
      method, redirect: 'error', signal: AbortSignal.timeout(120000),
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
    });
  } catch { throw Error('studio_transport_uncertain'); }
  if (!response.ok) throw Error('studio_http_' + response.status);
  const text = await response.text();
  if (text.length > 100000) throw Error('studio_response_too_large');
  try { return JSON.parse(text); } catch { throw Error('studio_response_invalid'); }
}

// A trigger cannot submit an image, recipient, caption, or editorial decision.
// It makes one POST and then checks its private persisted receipt. No send retry.
export async function runStudioTimer({ token, fetchImpl = fetch }) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw Error('studio_trigger_not_configured');
  const result = await request(fetchImpl, token, 'POST');
  const summary = safeSummary(result);
  if (summary.status === 'busy') return { ...summary, persisted: false };
  const readback = await request(fetchImpl, token, 'GET');
  const receipt = Array.isArray(readback.runs) ? readback.runs.find(row => row.cycleKey === result.cycleKey) : null;
  if (!receipt || receipt.status !== result.status || receipt.phase !== result.phase || receipt.outcome !== result.outcome
    || receipt.updatedAt !== result.updatedAt) throw Error('studio_receipt_not_verified');
  return { ...summary, persisted: true };
}

async function main() {
  try {
    const report = await runStudioTimer({ token: process.env.STUDIO_CONSULT_TOKEN });
    console.log('gaetano_studio_tick ' + JSON.stringify(report));
    if (report.status === 'failed' || report.status === 'blocked') process.exitCode = 1;
  } catch (error) {
    const code = typeof error?.message === 'string' && /^studio_[a-z0-9_]+$/.test(error.message) ? error.message : 'studio_timer_failed';
    console.error('gaetano_studio_tick_failed code=' + code);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
