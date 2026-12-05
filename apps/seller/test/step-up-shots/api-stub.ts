// The panel's API client, answered from fixtures: the payout account calls and the Security calls.
// 111111 is a wrong code, 999999 locks the code for ten minutes; anything else is left waiting.
export function callApi(_method: string, _path: string, body?: { code?: string }) {
  if (body?.code === '111111')
    return Promise.resolve({ ok: false, failure: { status: 400, code: 'second-factor.invalid' } });
  if (body?.code === '999999')
    return Promise.resolve({
      ok: false,
      failure: { status: 429, code: 'second-factor.locked', details: { retryAfterSeconds: 600 } },
    });
  return new Promise(() => undefined);
}
