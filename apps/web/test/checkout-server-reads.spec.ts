import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Config from '../src/storefront/config.ts';
import { loadCustomer } from '../src/storefront/customer-source.ts';
import { loadReturnedOrder } from '../src/storefront/source.ts';

// What the server reads for the checkout document (guest sign-up PR 4.1a).

const ORDER = '16fd2706-8baf-433b-82eb-8c7fada847da';
const state = vi.hoisted(() => {
  const initial: { signedIn: boolean; reads: string[]; answers: Record<string, unknown> } = {
    signedIn: true,
    reads: [],
    answers: {},
  };
  return initial;
});
vi.mock('../src/storefront/config.ts', async (original) => ({
  ...(await original<typeof Config>()),
  storefrontApiConfig: () => ({ marketId: 'AU' }),
  storefrontIsLive: () => true,
}));
vi.mock('../src/storefront/session.ts', () => ({
  hasSessionCookie: () => Promise.resolve(state.signedIn),
  sessionGet: (path: string) => {
    state.reads.push(path);
    return Promise.resolve(state.answers[path] ?? { kind: 'failed' });
  },
}));

const ok = (body: unknown) => ({ kind: 'ok', body });
beforeEach(() => {
  state.signedIn = true;
  state.reads = [];
  state.answers = {
    'identity/customer/session': ok({ email: 'jo@example.com', displayName: 'Jo', csrfToken: 'x' }),
    'customers/me/addresses': ok({ addresses: [] }),
  };
});

describe('the customer of the checkout page', () => {
  it('is the one of the session, without its token', async () => {
    const customer = await loadCustomer();
    expect(customer).toMatchObject({ email: 'jo@example.com', addresses: [] });
    expect(JSON.stringify(customer)).not.toContain('csrf');
  });

  it('is nobody without a session cookie, and nothing is asked', async () => {
    state.signedIn = false;
    expect(await loadCustomer()).toBeNull();
    expect(state.reads).toEqual([]);
  });

  it.each(['identity/customer/session', 'customers/me/addresses'])(
    'is left to the browser when %s cannot be read',
    async (path) => {
      state.answers[path] = { kind: 'failed' };
      expect(await loadCustomer()).toBeNull();
    },
  );
});

describe("the order of the bank's return address", () => {
  const read = (status: string) => {
    state.answers[`orders/${ORDER}`] = ok({ status, reference: 'MP-7K3D-9QXA', sellerOrders: [] });
    return loadReturnedOrder(ORDER.toUpperCase());
  };

  it('waits only while its payment event has not come', async () => {
    expect(await read('pending-payment')).toEqual({ reference: 'MP-7K3D-9QXA', waiting: ORDER });
    expect(await read('confirmed')).toEqual({ reference: 'MP-7K3D-9QXA', waiting: null });
    expect(await read('cancelled')).toEqual({ reference: 'MP-7K3D-9QXA', waiting: null });
  });

  it('is unknown when it cannot be read, and a text that is no id is never asked for', async () => {
    expect(await loadReturnedOrder(ORDER)).toEqual({ reference: null, waiting: null });
    state.reads = [];
    expect(await loadReturnedOrder('../x')).toEqual({ reference: null, waiting: null });
    expect(state.reads).toEqual([]);
  });
});
