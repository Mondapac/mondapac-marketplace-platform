import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as MapConfigModule from '../src/delivery/map-config.ts';

// With the API on, the leftover reads answer no sample: a closed store is an unknown slug, the
// account has no sample lists, and the Deliver to stub offers no made-up
// addresses or suburbs. Without the API the preview keeps its samples.

const world = vi.hoisted(() => ({
  api: true,
  session: {},
  /** Answers by path; a path without one gives the default. */
  reads: new Map<string, unknown>(),
  asked: [] as string[],
}));

vi.mock('next/headers', () => ({ headers: () => Promise.resolve(new Headers()) }));
vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve((key: string) => key),
  getLocale: () => Promise.resolve('en'),
}));
vi.mock('../src/delivery/places-server.ts', () => ({
  placesDeps: () => ({}),
  lookupIsLive: () => false,
}));
vi.mock('../src/delivery/map-config.ts', async (actual) => ({
  ...(await actual<typeof MapConfigModule>()),
  mapConfig: () => null,
}));
vi.mock('../src/storefront/session.ts', () => ({
  sessionGet: (path: string) => {
    world.asked.push(path);
    if (world.reads.has(path)) return Promise.resolve(world.reads.get(path));
    return Promise.resolve({
      kind: 'ok',
      body: path === 'identity/customer/session' ? world.session : { items: [] },
    });
  },
}));
vi.mock('../src/storefront/config.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  storefrontApiConfig: () =>
    world.api
      ? { apiBaseUrl: 'https://api.shop.example', hosts: [], clientAddressKey: null }
      : null,
}));

const { loadAccount, loadAccountOrder, loadClosedStore, loadDeliveryLocator } =
  await import('../src/storefront/source.ts');

beforeEach(() => {
  world.api = true;
  world.session = {};
  world.reads.clear();
  world.asked = [];
});

describe('with the API on', () => {
  it('knows no closed store: the sample slug is an unknown store', async () => {
    expect(await loadClosedStore('west-end-grocer')).toBeUndefined();
  });

  it('gives the account no sample lists', async () => {
    const account = await loadAccount();
    expect(account.live).toBe(true);
    expect(account.lists).toEqual([]);
  });

  it('marks a buyer without a password only when the session says false', async () => {
    expect((await loadAccount()).passwordSet).toBeUndefined();
    world.session = { passwordSet: true };
    expect((await loadAccount()).passwordSet).toBeUndefined();
    world.session = { passwordSet: 'false' };
    expect((await loadAccount()).passwordSet).toBeUndefined();
    world.session = { passwordSet: false };
    expect((await loadAccount()).passwordSet).toBe(false);
  });

  it('asks for the pickup address only for an order with a part still to collect', async () => {
    const orderId = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    const sellerId = '886313e1-3b8a-5372-9b90-0c9aee199e5d';
    const aud = (amount: string) => ({ amount, currency: 'AUD' });
    const order = (deliveryMethod: string) => ({
      kind: 'ok',
      body: {
        orderId,
        reference: 'MP-7K3D-9QXA',
        status: 'confirmed',
        confirmedAt: '2026-10-20T23:30:00.000Z',
        tax: aud('0'),
        sellerNotes: {},
        sellerOrders: [
          {
            sellerId,
            reference: 'MP-7K3D-9QXA-1',
            storeName: 'Halal Corner',
            fulfilment: 'to-ship',
            deliveredAt: null,
            deliveryMethod,
            shipping: aud('0'),
            lines: [
              {
                offerId: '0f8fad5b-d9cb-469f-a165-70867728950e',
                variantId: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
                quantity: 1,
                unitPrice: aud('1250'),
                productName: 'Lamb mince',
                variantLabel: null,
              },
            ],
          },
        ],
      },
    });
    const path = `orders/${orderId}`;
    const addresses = `${path}/pickup-addresses`;
    const shown = async () => {
      const read = await loadAccountOrder(orderId);
      return read === null || read === 'sample' ? read : read.parts[0].pickupAddress;
    };

    world.reads.set(path, order('pickup'));
    world.reads.set(addresses, {
      kind: 'ok',
      body: { pickupAddresses: [{ sellerId, lines: ['12 Sample Street'] }] },
    });
    expect(await shown()).toEqual(['12 Sample Street']);
    // The order still shows when only the address fails.
    world.reads.set(addresses, { kind: 'unavailable' });
    expect(await shown()).toBeNull();
    world.asked = [];
    world.reads.set(path, order('instant'));
    expect(await shown()).toBeUndefined();
    expect(world.asked).not.toContain(addresses);
  });

  it('offers no made-up address or suburb to the Deliver to stub', async () => {
    const locator = await loadDeliveryLocator();
    expect(locator.addresses).toEqual([]);
    expect(locator.suburbs).toEqual([]);
    // The open areas could not be read here (no listed host): no name rather than the sample's.
    expect(locator.area).toEqual({ name: null, boundary: [] });
  });
});

describe('without the API (the preview)', () => {
  it('keeps the samples', async () => {
    world.api = false;
    expect(await loadClosedStore('west-end-grocer')).toBeDefined();
    expect((await loadAccount()).lists.length).toBeGreaterThan(0);
    expect((await loadDeliveryLocator()).addresses.length).toBeGreaterThan(0);
  });
});
