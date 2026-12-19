// The panel's API client, answered from fixtures: a sent request comes back as waiting.
// `?s=dialog-too-many` and `?s=dialog-open-exists` answer the refusal of that name.
export function callApi(_method: string, path: string, body?: Record<string, unknown>) {
  if (path.endsWith('/withdraw')) return new Promise(() => undefined);
  const scenario = new URLSearchParams(globalThis.location.search).get('s') ?? '';
  if (scenario === 'dialog-too-many' || scenario === 'dialog-open-exists') {
    const code =
      scenario === 'dialog-too-many' ? 'activity-request.too-many' : 'activity-request.open-exists';
    return Promise.resolve({ ok: false, failure: { status: 409, code } });
  }
  return Promise.resolve({
    ok: true,
    status: 201,
    body: {
      id: '0190a000-0000-7000-8000-0000000000c1',
      version: 1,
      status: 'open',
      before: { mainActivityId: null, extraActivityIds: [] },
      requested: body,
      note: typeof body?.['note'] === 'string' ? body['note'] : '',
      requestedAt: new Date().toISOString(),
      decidedAt: null,
      reason: null,
    },
  });
}
