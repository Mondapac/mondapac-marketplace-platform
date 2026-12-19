// The panel's API client, answered from fixtures: a sent request comes back as waiting.
export function callApi(_method: string, path: string, body?: Record<string, unknown>) {
  if (path.endsWith('/withdraw')) return new Promise(() => undefined);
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
