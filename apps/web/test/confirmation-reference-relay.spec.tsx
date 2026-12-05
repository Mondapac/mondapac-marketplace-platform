// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLateReferences } from '../src/checkout/payment-result.tsx';
import { parseStorefrontApiConfig, type StorefrontApiConfig } from '../src/storefront/config.ts';
import { relaySession } from '../src/storefront/session-relay.ts';

// BUG-059: the confirmation page's late read of the order's number goes through the storefront
// relay, which cuts the order down before it reaches the browser. The hook's tests with a fake
// read passed while the relay dropped the reference, so this test runs the page's real read
// (readOrderReferences, the hook's default) through the real relay, with only the API faked.

const CONFIG = parseStorefrontApiConfig({
  API_BASE_URL: 'http://localhost:3000',
  STOREFRONT_HOSTS: 'http://storefront.localhost:3003=AU',
  BFF_CLIENT_ADDRESS_KEY_ID: 'storefront',
  BFF_CLIENT_ADDRESS_SECRET: Buffer.alloc(32, 7).toString('base64'),
}) as StorefrontApiConfig;

const ORIGIN = 'http://storefront.localhost:3003';
const ORDER = '0b6f2a4e-8c1d-4f3a-9b2e-5d7c6a1f0e93';
const SELLER_A = '3a1c2b4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const SELLER_B = '7d2e9f10-1a2b-4c3d-8e4f-5a6b7c8d9e0f';

/** The API's full answer for the buyer's own order, as `GET orders/:id` gives it. */
const FULL_ORDER = {
  orderId: ORDER,
  status: 'confirmed',
  reference: 'MP-4MJB-AYT7',
  paymentState: 'captured',
  shipTo: { recipientFirstName: 'Sam', line1: '1 Hidden St', phone: '+61400000000' },
  sellerOrders: [
    { sellerId: SELLER_A, reference: 'MP-4MJB-AYT7-1', lines: [{ productName: 'Brisket' }] },
    { sellerId: SELLER_B, reference: 'MP-4MJB-AYT7-2', lines: [{ productName: 'Lamb' }] },
  ],
};

/** The browser's `fetch('/api/…')` answered by the real relay, in front of a fake API. */
function browserThroughRelay(apiAnswer: () => Response) {
  const seen: string[] = [];
  const apiFetch = ((url: string) =>
    Promise.resolve(
      new URL(url).pathname === `/orders/${ORDER}`
        ? apiAnswer()
        : new Response(null, { status: 404 }),
    )) as unknown as typeof fetch;
  const browserFetch = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, ORIGIN);
    const path = url.pathname.replace(/^\/api\//u, '').split('/');
    const response = await relaySession(
      CONFIG,
      new Request(url, {
        method: init?.method ?? 'GET',
        headers: {
          ...(init?.headers as Record<string, string> | undefined),
          host: 'storefront.localhost:3003',
          'sec-fetch-site': 'same-origin',
          'x-mp-client-address': '203.0.113.9',
        },
      }),
      path,
      apiFetch,
      () => undefined,
    );
    seen.push(await response.clone().text());
    return response;
  });
  vi.stubGlobal('fetch', browserFetch);
  return { browserFetch, seen };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('confirmation page: late order number through the storefront relay (BUG-059)', () => {
  it('shows the order and part references the API gave, and nothing else of the order', async () => {
    const { browserFetch, seen } = browserThroughRelay(() => Response.json(FULL_ORDER));
    const { result } = renderHook(() => useLateReferences(null, ORDER, 'confirmed'));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

    expect(browserFetch).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual({
      reference: 'MP-4MJB-AYT7',
      parts: { [SELLER_A]: 'MP-4MJB-AYT7-1', [SELLER_B]: 'MP-4MJB-AYT7-2' },
    });
    // What reached the browser: the status and the references only.
    expect(JSON.parse(seen[0] ?? '')).toEqual({
      status: 'confirmed',
      reference: 'MP-4MJB-AYT7',
      sellerOrders: [
        { sellerId: SELLER_A, reference: 'MP-4MJB-AYT7-1' },
        { sellerId: SELLER_B, reference: 'MP-4MJB-AYT7-2' },
      ],
    });
    expect(seen[0]).not.toContain('Hidden St');
    expect(seen[0]).not.toContain('Brisket');
    expect(seen[0]).not.toContain('paymentState');
  });

  it('keeps no number while the API has none to give (the page keeps reading)', async () => {
    const { browserFetch } = browserThroughRelay(() =>
      Response.json({ ...FULL_ORDER, status: 'pending-payment', reference: null }),
    );
    const { result } = renderHook(() =>
      useLateReferences(null, ORDER, 'confirming', undefined, []),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(browserFetch).toHaveBeenCalledTimes(1);
    expect(result.current).toBeNull();
  });
});
