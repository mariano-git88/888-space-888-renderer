// Only fixed categories, numeric provider codes and booleans survive this boundary.
// Provider messages, URLs, request bodies, tokens and stack traces are never retained.
const categories = new Set(['provider_rejected', 'provider_response_invalid', 'provider_timeout', 'provider_transport_failed', 'authorization_required', 'authorization_expired', 'account_mismatch', 'not_configured', 'storage_unavailable', 'internal_failure']);
const integer = value => Number.isSafeInteger(value) && value >= 0 && value <= 2147483647 ? value : undefined;

export function diagnostic(error) {
  const source = error?.diagnostic;
  const category = categories.has(source?.category) ? source.category
    : categories.has(error?.code) ? error.code : 'internal_failure';
  const safe = { category };
  if (category === 'provider_rejected' || category === 'provider_response_invalid') {
    const status = integer(source?.httpStatus);
    if (status >= 100 && status <= 599) safe.httpStatus = status;
  }
  if (category === 'provider_rejected') {
    const code = integer(source?.providerCode), subcode = integer(source?.providerSubcode);
    if (code !== undefined) safe.providerCode = code;
    if (subcode !== undefined) safe.providerSubcode = subcode;
    if (typeof source?.transient === 'boolean') safe.transient = source.transient;
  }
  return safe;
}

export function diagnosticError(category, fields = {}) {
  const error = new Error(category === 'provider_rejected' ? 'meta_request_failed' : category);
  error.code = category === 'provider_rejected' ? 'meta_request_failed' : category;
  error.diagnostic = diagnostic({ diagnostic: { ...fields, category } });
  return error;
}

export async function readProviderJSON(fetchImpl, url, options) {
  let response;
  try { response = await fetchImpl(url, options); }
  catch (error) {
    throw diagnosticError(error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'provider_timeout' : 'provider_transport_failed');
  }
  let body;
  try { body = await response.json(); }
  catch { throw diagnosticError('provider_response_invalid', {httpStatus: response.status}); }
  if (!response.ok || body?.error) {
    throw diagnosticError('provider_rejected', {
      httpStatus: response.status,
      providerCode: body?.error?.code,
      providerSubcode: body?.error?.error_subcode,
      transient: body?.error?.is_transient,
    });
  }
  return body;
}

export function outcome(status, { checks = 0, successes = 0, skips = 0, diagnostics = [] } = {}) {
  const statuses = new Set(['succeeded', 'partial', 'failed', 'skipped', 'blocked', 'busy']);
  const count = value => Number.isSafeInteger(value) && value >= 0 ? Math.min(value, 100) : 0;
  return {
    status: statuses.has(status) ? status : 'failed',
    checks: count(checks), successes: count(successes), skips: count(skips),
    diagnostics: diagnostics.slice(0, 12).map(value => diagnostic({ diagnostic: value })),
  };
}
