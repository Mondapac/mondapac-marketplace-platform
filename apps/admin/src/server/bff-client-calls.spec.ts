import path from 'node:path';
import { HOLE, clientCalls, filled } from '@mondapac/panel-server/testing/client-calls';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { relay } from './bff.ts';
import type { PanelConfig } from './config.ts';

// bff-all-client-paths.spec.ts reads only the calls that spell their path in place. Most of the
// panel's calls take it from a constant or a builder (the page editor's draftLayoutPath), and those
// routes went missing from the relay unseen: adding a section answered 404. This reads every call
// with the TypeScript compiler and sends it through the real relay.
const ORIGIN = 'http://admin.localhost:3002';
const config: PanelConfig = {
  apiBaseUrl: 'http://api.test',
  hosts: [{ origin: ORIGIN, host: ORIGIN.slice(7), marketId: 'AU' }],
  passwordMinLength: 15,
  passwordMaxLength: 128,
  marketName: 'Australia',
  locale: 'en-AU',
  supportEmail: 'support@example.com',
  clientAddressKey: null,
};

/** Paths the types allow but the code never asks for, each with why. */
const NEVER_ASKED: Readonly<Record<string, string>> = {
  'POST catalog/admin/attribute-archive-requests/:x/cancel':
    'an archive request is confirmed there and cancelled on the relaxations route',
  'POST certification/admin/claim-policies/:x/reactivations/:x/approve':
    'only a certificate type is reactivated, never a claim policy',
  'POST catalog/admin/offers/:x/reject': 'Reject is offered for an edit, never for a first Offer',
};

async function crosses(method: string, target: string): Promise<boolean> {
  for (const candidate of filled(target)) {
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response('{}', { status: 200 })),
    );
    const request = new Request(`${ORIGIN}/api/${candidate}`, {
      method,
      headers: {
        host: ORIGIN.slice(7),
        origin: ORIGIN,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
        cookie: '__Host-session-admin-AU=x',
      },
      ...(method === 'GET' ? {} : { body: '{}' }),
    });
    await relay(config, request, candidate.split('/'), upstream);
    if (upstream.mock.calls.length > 0) return true;
  }
  return false;
}

describe('every path the panel code calls passes the relay allowlist', () => {
  let found: ReturnType<typeof clientCalls>;
  // One read of the whole app by the compiler: some 20 s on a slow machine.
  beforeAll(() => {
    found = clientCalls(path.join(import.meta.dirname, '../..'));
  }, 180_000);

  it('finds calls whose path a constant, a builder or a wrapper holds', () => {
    const keys = new Set(
      found.calls.flatMap((call) =>
        call.methods.map((method) => `${method} ${call.target.replaceAll(HOLE, ':x')}`),
      ),
    );
    for (const key of [
      'PUT storefront/admin/pages/:x/draft/layout',
      'POST storefront/admin/pages/:x/discard-draft',
    ]) {
      expect(keys.has(key), key).toBe(true);
    }
  });

  it('relays every call (no 404 for a route a page uses)', async () => {
    const refused = new Set<string>();
    for (const call of found.calls) {
      const answers = await Promise.all(call.methods.map((method) => crosses(method, call.target)));
      if (!answers.includes(true)) {
        refused.add(
          `${call.methods.join('|')} ${call.target.replaceAll(HOLE, ':x')} ${call.where}`,
        );
      }
    }
    const named = [...refused].map((line) => line.replace(/ \S+$/u, ''));
    expect([...refused].filter((_, at) => NEVER_ASKED[named[at] ?? ''] === undefined)).toEqual([]);
    // An entry the code no longer needs is removed from the list.
    expect(Object.keys(NEVER_ASKED).filter((key) => !named.includes(key))).toEqual([]);
  }, 60_000);

  it('knows the path of every call but the ones a wrapper passes on', () => {
    expect(found.unresolved.map((line) => line.replace(/:\d+ /u, ' '))).toEqual([
      // The bell's feed (packages/ui) names the path: the two notice reads, tested in bff.spec.ts.
      'notifications/admin-notifications.tsx path',
      // These pass on what their callers give them, and those calls are read where they are made.
      'step-up/step-up.tsx path',
      'step-up/step-up.tsx path',
    ]);
  });
});
