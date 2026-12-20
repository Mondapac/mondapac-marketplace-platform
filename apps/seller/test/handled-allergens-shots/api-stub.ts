// The panel's API client, answered from fixtures: a save comes back as saved.
export function callApi(_method: string, _path: string, body?: Record<string, unknown>) {
  return Promise.resolve({
    ok: true,
    status: 200,
    body: {
      version: 4,
      minimumOrder: null,
      currency: 'AUD',
      maximumAmount: 10_000_000,
      handledAllergens: body?.['handledAllergens'] ?? [],
    },
  });
}
