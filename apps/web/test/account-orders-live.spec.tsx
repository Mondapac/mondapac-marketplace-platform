// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { AccountArea } from '../src/account/account-area.tsx';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { accountOrderOf } from '../src/account/live-orders.ts';
import { OrderDetails } from '../src/account/order-details.tsx';
import { useAccount } from '../src/account/account-state.tsx';
import { AccountOrders } from '../src/account/orders.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { loadAccount } from '../src/storefront/source.ts';
import type { AccountOrder } from '../src/storefront/types.ts';

// The account's orders on real data: the pages link a real order by its id, its page shows what
// the API holds (no cancel, no "not charged" claim, no GST line without a tax record) and Buy
// again sends each sell unit to the real cart.

vi.mock('next/navigation', () => ({
  usePathname: () => '/account/orders',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));

const ORDER = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const OFFER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const VARIANT = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const SELLER = '886313e1-3b8a-5372-9b90-0c9aee199e5d';

type Answer = { status: number; body?: unknown };
let answers: Record<string, Answer>;
let calls: { method: string; path: string; body: unknown }[];
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  const method = init?.method ?? 'GET';
  const path = url.replace(/^\/api\//, '');
  calls.push({
    method,
    path,
    body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
  });
  const { status, body } = answers[`${method} ${path}`] ?? { status: 404, body: {} };
  return Promise.resolve(
    new Response(JSON.stringify(body ?? {}), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
});

const aud = (amount: string) => ({ amount, currency: 'AUD' });
const body = (extra: object = {}) => ({
  orderId: ORDER,
  reference: 'MP-7K3D-9QXA',
  status: 'confirmed',
  confirmedAt: '2026-10-20T23:30:00.000Z',
  tax: aud('341'),
  sellerNotes: {},
  sellerOrders: [
    {
      sellerId: SELLER,
      reference: 'MP-7K3D-9QXA-1',
      storeName: 'Halal Corner',
      fulfilment: 'shipped',
      deliveredAt: null,
      deliveryMethod: 'instant',
      shipping: aud('750'),
      lines: [
        {
          offerId: OFFER,
          variantId: VARIANT,
          quantity: 2,
          unitPrice: aud('1250'),
          productName: 'Lamb mince',
          variantLabel: '500 g',
        },
      ],
    },
  ],
  ...extra,
});
const LABELS = { unnamedItem: 'Item no longer listed', unnamedSeller: 'Seller' };
const real = (extra: object = {}, to = 'Jo Citizen: 1 Main St, Kedron QLD 4031') =>
  accountOrderOf(body(extra), LABELS, to) as AccountOrder;

beforeEach(() => {
  calls = [];
  answers = {
    'GET identity/customer/session': {
      status: 200,
      body: { accountId: 'a1', email: 'jo@example.com', displayName: 'Jo', csrfToken: 'csrf-1' },
    },
    'GET customers/me/addresses': { status: 200, body: { addresses: [], limit: 10 } },
    'GET cart/saved': { status: 200, body: { items: [] } },
    'GET cart': { status: 200, body: { groups: [], lineCount: 0 } },
    'POST cart/items': { status: 201, body: {} },
  };
  forgetCsrfToken();
  vi.stubGlobal('fetch', fetchMock);
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const sample = await loadAccount();

function renderLive(orders: readonly AccountOrder[], children: ReactNode, marketTimezone?: string) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider live initialLiveCart={null}>
        <main>
          <AccountArea
            source={{
              ...sample,
              live: true,
              orders,
              ...(marketTimezone === undefined ? {} : { marketTimezone }),
            }}
          >
            {children}
          </AccountArea>
        </main>
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}

// The page mounts its <main> first and fills it once the account is read, so a test that takes
// <main> as soon as it exists can run on an empty page under load: wait for its content.
const mainWithContent = async (): Promise<HTMLElement> => {
  const page = await screen.findByRole('main');
  await waitFor(() => expect(page.childElementCount).toBeGreaterThan(0));
  return page;
};

describe('orders list', () => {
  it('shows the API counts on the tabs, which cover more orders than the page loaded', async () => {
    const orders = [accountOrderOf(body(), { unnamedItem: 'Item', unnamedSeller: 'Seller' })!];
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider live initialLiveCart={null}>
          <main>
            <AccountArea
              source={{
                ...sample,
                live: true,
                orders,
                orderCounts: { all: 140, 'in-progress': 12, delivered: 120, cancelled: 8 },
              }}
            >
              <AccountOrders />
            </AccountArea>
          </main>
        </StoreProvider>
      </NextIntlClientProvider>,
    );
    const page = await mainWithContent();
    const tabs = within(page).getByRole('group', { name: 'Filter orders' });
    const numbers = within(tabs)
      .getAllByRole('button')
      .map((b) => b.textContent);
    expect(numbers).toEqual(['All140', 'In progress12', 'Delivered120', 'Cancelled8']);
  });

  it('shows no number when the API counts are missing', async () => {
    const orders = [accountOrderOf(body(), { unnamedItem: 'Item', unnamedSeller: 'Seller' })!];
    renderLive(orders, <AccountOrders />);
    const page = await mainWithContent();
    const tabs = within(page).getByRole('group', { name: 'Filter orders' });
    expect(
      within(tabs)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['All', 'In progress', 'Delivered', 'Cancelled']);
  });

  it('shows two orders placed together under their own references, with no duplicate-key error', async () => {
    // Order ids are time-ordered: orders placed within about a minute share their first eight
    // characters. The API's reference is unique, and the list keys on the id.
    const twin = '3f2504e0-0000-41d3-9a0c-0305e82c3302';
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderLive([real(), real({ orderId: twin, reference: 'MP-B2C4-D6F8' })], <AccountOrders />);
    expect(await screen.findByRole('article', { name: 'MP-7K3D-9QXA' })).toBeTruthy();
    expect(await screen.findByRole('article', { name: 'MP-B2C4-D6F8' })).toBeTruthy();
    const hrefs = screen
      .getAllByRole('link', { name: /view order/i })
      .map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual([`/account/orders/${ORDER}`, `/account/orders/${twin}`]);
    expect(errors.mock.calls.flat().join(' ')).not.toMatch(/same key/u);
    errors.mockRestore();
  });

  it('shows an order a fresh read brings after the page opened with none (BUG-F15)', async () => {
    const view = (orders: readonly AccountOrder[]) => (
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider live initialLiveCart={null}>
          <main>
            <AccountArea source={{ ...sample, live: true, orders }}>
              <AccountOrders />
            </AccountArea>
          </main>
        </StoreProvider>
      </NextIntlClientProvider>
    );
    const page = render(view([]));
    expect(await screen.findByText('No orders yet')).toBeTruthy();
    page.rerender(view([real()]));
    expect(await screen.findByRole('article', { name: 'MP-7K3D-9QXA' })).toBeTruthy();
  });

  it("counts the placed day in the Market's time zone, not UTC (BUG-F16)", async () => {
    // Paid 20 Oct 23:30 UTC = 21 Oct in Brisbane.
    const order = real({ confirmedAt: '2026-10-20T23:30:00.000Z' });
    renderLive([order], <AccountOrders />, 'Australia/Brisbane');
    const card = await screen.findByRole('article', { name: 'MP-7K3D-9QXA' });
    expect(within(card).getByText('Oct 21, 2026')).toBeTruthy();
    cleanup();
    renderLive([order], <AccountOrders />);
    const utc = await screen.findByRole('article', { name: 'MP-7K3D-9QXA' });
    expect(within(utc).getByText('Oct 20, 2026')).toBeTruthy();
  });

  it('links a real order by its id and shows its short reference', async () => {
    renderLive([real()], <AccountOrders />);
    const link = await screen.findByRole('link', { name: /View order MP-7K3D-9QXA/ });
    expect(link.getAttribute('href')).toBe(`/account/orders/${ORDER}`);
  });
});

describe('order page', () => {
  it('shows the parts, address and GST of the order the server read, and no cancel', async () => {
    renderLive([], <OrderDetails reference={ORDER} order={real()} />);
    const page = await mainWithContent();
    expect(await within(page).findByText('Order MP-7K3D-9QXA')).toBeTruthy();
    expect(within(page).getByText('Halal Corner')).toBeTruthy();
    expect(within(page).getByText('Lamb mince, 500 g')).toBeTruthy();
    expect(within(page).getByText('Jo Citizen: 1 Main St, Kedron QLD 4031')).toBeTruthy();
    expect(
      within(page).getByText('Prices include any GST. GST in this order: A$3.41.'),
    ).toBeTruthy();
    expect(within(page).queryByRole('button', { name: 'Cancel order' })).toBeNull();
  });

  it('shows the discounts on the items and the delivery, and the total the buyer paid', async () => {
    const discounted: { sellerOrders: Record<string, unknown>[] } = body();
    discounted.sellerOrders[0] = {
      ...discounted.sellerOrders[0]!,
      discount: aud('500'),
      shippingDiscount: aud('750'),
    };
    const order = accountOrderOf(discounted, LABELS, '') as AccountOrder;
    renderLive([], <OrderDetails reference={ORDER} order={order} />);
    const page = await mainWithContent();
    const summary = await within(page).findByRole('region', { name: 'Summary' });
    expect(within(summary).getByText('Discount')).toBeTruthy();
    expect(within(summary).getByText('−A$5.00')).toBeTruthy();
    expect(within(summary).getByText('Delivery discount')).toBeTruthy();
    expect(within(summary).getByText('−A$7.50')).toBeTruthy();
    expect(within(summary).getByText('A$20.00')).toBeTruthy();
    // The seller's part names its own delivery discount too.
    expect(within(page).getAllByText('Delivery discount')).toHaveLength(2);
  });

  it('shows the cashback that waits for the seller’s payout, with its day, as a note only', async () => {
    renderLive(
      [],
      <OrderDetails
        reference={ORDER}
        order={real()}
        upcomingCashback={[
          { amount: { amount: 400, currency: 'AUD' }, creditOn: '2026-12-01' },
          { amount: { amount: 150, currency: 'AUD' }, creditOn: null },
        ]}
      />,
    );
    const page = await mainWithContent();
    expect(
      await within(page).findByText(
        'Cashback of A$4.00 will be added to your wallet on Dec 1, 2026.',
      ),
    ).toBeTruthy();
    expect(within(page).getByText('Cashback of A$1.50 is on its way to your wallet.')).toBeTruthy();
  });

  it('says nothing about charges on a cancelled order, and no GST without a tax record', async () => {
    renderLive(
      [],
      <OrderDetails reference={ORDER} order={real({ status: 'cancelled', tax: null }, '')} />,
    );
    const page = await mainWithContent();
    expect(await within(page).findByText('Order MP-7K3D-9QXA')).toBeTruthy();
    expect(within(page).queryByText(/Your card was not charged/)).toBeNull();
    expect(within(page).queryByText(/Includes .* GST/)).toBeNull();
    expect(within(page).queryByRole('heading', { name: 'Delivered to' })).toBeNull();
  });

  it('Buy again adds each sell unit to the real cart', async () => {
    renderLive([], <OrderDetails reference={ORDER} order={real()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Buy again' }));
    await waitFor(() =>
      expect(calls.filter((c) => c.method === 'POST' && c.path === 'cart/items')).not.toEqual([]),
    );
    const adds = calls.filter((c) => c.method === 'POST' && c.path === 'cart/items');
    expect(adds[0]?.body).toEqual(expect.objectContaining({ offerId: OFFER, variantId: VARIANT }));
  });

  it('Buy again sends a line of 2 once, with quantity 2, not once per unit', async () => {
    renderLive([], <OrderDetails reference={ORDER} order={real()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Buy again' }));
    await waitFor(() =>
      expect(calls.filter((c) => c.method === 'POST' && c.path === 'cart/items')).not.toEqual([]),
    );
    // Let any further queued sends run before counting.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const adds = calls.filter((c) => c.method === 'POST' && c.path === 'cart/items');
    expect(adds).toHaveLength(1);
    expect(adds[0]?.body).toEqual(
      expect.objectContaining({ offerId: OFFER, variantId: VARIANT, quantity: 2 }),
    );
  });

  describe('seller accept flow states', () => {
    const SELLER_ORDER = '6f1c2f4e-0d1b-4b43-9a53-2d2c5f2b9a10';
    const part = (extra: object) =>
      body({
        sellerOrders: [
          {
            ...body().sellerOrders[0]!,
            fulfilment: 'to-ship',
            sellerOrderId: SELLER_ORDER,
            ...extra,
          },
        ],
      });
    const show = async (extra: object) => {
      const order = accountOrderOf(part(extra), LABELS, '') as AccountOrder;
      renderLive([], <OrderDetails reference={ORDER} order={order} />);
      return mainWithContent();
    };
    const stepsOf = (page: HTMLElement) =>
      within(within(page).getByRole('list', { name: 'Delivery progress' }))
        .getAllByRole('listitem')
        .filter((li) => li.className === 'on')
        .map((li) => li.textContent);

    it('says it waits for the seller, with what happens if it never answers', async () => {
      const page = await show({ stage: 'awaiting-acceptance' });
      expect(within(page).getByText('Waiting for the seller to accept')).toBeTruthy();
      expect(within(page).getByText(/refunded in full/u)).toBeTruthy();
      expect(stepsOf(page)).toEqual(['Placed']);
    });

    it('moves to Accepted once the seller accepts', async () => {
      const page = await show({ stage: 'preparing' });
      expect(within(page).getByText('The seller is preparing it')).toBeTruthy();
      expect(stepsOf(page)).toEqual(['Placed', 'Accepted']);
    });

    it.each([
      ['seller-rejected', 'Declined by the seller, refunded', /could not fill this part/u],
      ['expired', 'Not fulfilled in time, refunded', /did not answer in time/u],
      ['not-ready', 'Not fulfilled in time, refunded', /did not get this part ready in time/u],
      ['uncollected', 'Not fulfilled in time, refunded', /was not collected from .* in time/u],
      ['customer', 'Cancelled', /You cancelled this part/u],
    ])(
      'shows a %s part as over, with its refund sentence and no progress line',
      async (kind, badge, sentence) => {
        const page = await show({
          stage: 'cancelled',
          cancelledAt: '2026-10-21T01:00:00.000Z',
          cancelKind: kind,
        });
        expect(within(page).getAllByText(badge).length).toBeGreaterThan(0);
        expect(within(page).getByText(sentence)).toBeTruthy();
        expect(within(page).queryByRole('list', { name: 'Delivery progress' })).toBeNull();
      },
    );
  });

  it('shows what store credit and the card paid, and never says the money goes to the card alone', async () => {
    const cash = (amount: string) => ({ amount, currency: 'AUD' });
    const order = real({
      storeCredit: cash('1234'),
      cardAmount: cash('766'),
      sellerOrders: [
        {
          ...body().sellerOrders[0]!,
          fulfilment: 'to-ship',
          cancelledAt: '2026-10-21T01:00:00.000Z',
          cancelKind: 'customer',
        },
      ],
    });
    renderLive([order], <OrderDetails reference={ORDER} order={order} />);
    const page = await mainWithContent();
    expect(within(page).getByText('Paid with store credit').nextElementSibling?.textContent).toBe(
      'A$12.34',
    );
    expect(within(page).getByText('Paid by card').nextElementSibling?.textContent).toBe('A$7.66');
    expect(within(page).getByText(/the way you paid \(card or store credit\)/u)).toBeTruthy();
    expect(within(page).queryByText(/to your card/u)).toBeNull();
  });

  describe('buyer cancel of one part', () => {
    const SELLER_ORDER = '6f1c2f4e-0d1b-4b43-9a53-2d2c5f2b9a10';
    const route = `POST orders/${ORDER}/seller-orders/${SELLER_ORDER}/cancel`;
    const open = async (stage: string) => {
      const order = real({
        sellerOrders: [
          { ...body().sellerOrders[0]!, fulfilment: 'to-ship', sellerOrderId: SELLER_ORDER, stage },
        ],
      });
      renderLive([order], <OrderDetails reference={ORDER} order={order} />);
      return mainWithContent();
    };

    it.each(['awaiting-acceptance', 'preparing'])(
      'offers Cancel this part while the part is %s, and only after asking',
      async (stage) => {
        const page = await open(stage);
        fireEvent.click(within(page).getByRole('button', { name: 'Cancel this part' }));
        expect(within(page).getByRole('alertdialog')).toBeTruthy();
        expect(calls.some((c) => c.path.includes('/cancel'))).toBe(false);
        fireEvent.click(within(page).getByRole('button', { name: 'Keep it' }));
        expect(within(page).queryByRole('alertdialog')).toBeNull();
        expect(calls.some((c) => c.path.includes('/cancel'))).toBe(false);
      },
    );

    it('has no Cancel button once the part is ready, shipped, over, or has no id', async () => {
      for (const stage of ['ready', 'shipped']) {
        const page = await open(stage);
        expect(within(page).queryByRole('button', { name: 'Cancel this part' })).toBeNull();
        cleanup();
      }
      const order = real({
        sellerOrders: [{ ...body().sellerOrders[0]!, fulfilment: 'to-ship', stage: 'preparing' }],
      });
      renderLive([order], <OrderDetails reference={ORDER} order={order} />);
      expect(screen.queryByRole('button', { name: 'Cancel this part' })).toBeNull();
    });

    it('posts the cancel to the API and shows the part cancelled only after it answered', async () => {
      answers[route] = { status: 200, body: { orderId: ORDER, cancelKind: 'customer' } };
      const page = await open('preparing');
      fireEvent.click(within(page).getByRole('button', { name: 'Cancel this part' }));
      fireEvent.click(within(page).getByRole('button', { name: 'Yes, cancel this part' }));
      await waitFor(() => expect(within(page).getByText(/You cancelled this part/u)).toBeTruthy());
      expect(calls.filter((c) => c.path === route.slice(5))).toHaveLength(1);
      expect(within(page).queryByRole('button', { name: 'Cancel this part' })).toBeNull();
    });

    it.each([
      [409, 'ordering.cancel-too-late', /just marked this part ready/u],
      [409, 'ordering.seller-order-cancelled', /already cancelled/u],
      [409, 'ordering.refund-disabled', /cannot cancel it right now/u],
      [404, 'ordering.order-not-found', /could not find this order/u],
    ])('says why on a %s %s and leaves the part as it was', async (status, code, sentence) => {
      answers[route] = { status, body: { code } };
      const page = await open('awaiting-acceptance');
      fireEvent.click(within(page).getByRole('button', { name: 'Cancel this part' }));
      fireEvent.click(within(page).getByRole('button', { name: 'Yes, cancel this part' }));
      await waitFor(() => expect(within(page).getByText(sentence)).toBeTruthy());
      expect(within(page).getByText('Waiting for the seller to accept')).toBeTruthy();
    });

    it('says it could not cancel when the request fails', async () => {
      answers[route] = { status: 503, body: {} };
      const page = await open('preparing');
      fireEvent.click(within(page).getByRole('button', { name: 'Cancel this part' }));
      fireEvent.click(within(page).getByRole('button', { name: 'Yes, cancel this part' }));
      await waitFor(() => expect(within(page).getByText(/could not cancel it/u)).toBeTruthy());
    });
  });

  describe('pickup code (BUG-050)', () => {
    const pickupBody = (code: object) =>
      body({
        sellerOrders: [
          {
            ...body().sellerOrders[0]!,
            fulfilment: 'to-ship',
            deliveryMethod: 'pickup',
            readyAt: '2026-10-21T01:00:00.000Z',
            shipping: aud('0'),
          },
        ],
        pickupCodes: [{ sellerId: SELLER, code: '0427', attemptsLeft: 5, locked: false, ...code }],
      });
    const renew = `POST orders/${ORDER}/pickup/${SELLER}/regenerate`;
    const shownCode = (page: HTMLElement) =>
      within(page)
        .getByRole('img', { name: /^\d \d \d \d$/ })
        .getAttribute('aria-label');

    it('shows the code the API answered for a ready pickup part', async () => {
      const order = accountOrderOf(pickupBody({}), LABELS, '') as AccountOrder;
      renderLive([], <OrderDetails reference={ORDER} order={order} />);
      const page = await mainWithContent();
      expect(await within(page).findByText('Pickup code for Halal Corner')).toBeTruthy();
      expect(shownCode(page)).toBe('0 4 2 7');
    });

    it('says until when to collect it, in the zone of the Market, and nothing without a deadline', async () => {
      const deadline = [{ sellerId: SELLER, collectBy: '2027-01-01T05:00:00Z' }];
      const withDeadline = { ...pickupBody({}), pickupDeadlines: deadline };
      const order = accountOrderOf(withDeadline, LABELS, '') as AccountOrder;
      renderLive([], <OrderDetails reference={ORDER} order={order} />, 'Australia/Brisbane');
      const page = await mainWithContent();
      const line = await within(page).findByText(/^Please collect it by/u);
      expect(line.textContent).toMatch(
        /^Please collect it by Fri, Jan 1, 2027, 3:00\sPM\sGMT\+10\. After that we cancel this part and refund you in full\.$/u,
      );
      cleanup();
      const open = accountOrderOf(pickupBody({}), LABELS, '') as AccountOrder;
      renderLive([], <OrderDetails reference={ORDER} order={open} />, 'Australia/Brisbane');
      const plain = await mainWithContent();
      await within(plain).findByText('Pickup code for Halal Corner');
      expect(within(plain).queryByText(/collect it by/u)).toBeNull();
    });

    it("says a late delivery's new time in the zone of the delivery", async () => {
      const body = {
        ...pickupBody({}),
        pickupCodes: [],
        deliveryDelays: [
          {
            sellerId: SELLER,
            estimatedArrivalAt: '2027-01-01T05:00:00Z',
            zone: 'Australia/Brisbane',
          },
        ],
      };
      const order = accountOrderOf(body, LABELS, '') as AccountOrder;
      renderLive([], <OrderDetails reference={ORDER} order={order} />, 'Pacific/Chatham');
      const page = await mainWithContent();
      const line = await within(page).findByText(/^This delivery is running late/u);
      expect(line.textContent?.replace(/[\u2066-\u2069]/gu, '')).toMatch(
        /New expected time: Fri, Jan 1, 2027, 3:00\sPM\sGMT\+10\.$/u,
      );
    });

    it('shows pickup progress as Placed, Accepted, Ready, Collected, with no delivery step', async () => {
      const order = accountOrderOf(pickupBody({}), LABELS, '') as AccountOrder;
      renderLive([], <OrderDetails reference={ORDER} order={order} />);
      const page = await mainWithContent();
      const steps = within(within(page).getByRole('list', { name: 'Delivery progress' }))
        .getAllByRole('listitem')
        .map((li) => li.textContent);
      expect(steps).toEqual(['Placed', 'Accepted', 'Ready', 'Collected']);
      expect(within(page).queryByText('Out for delivery')).toBeNull();
    });

    describe('a collected pickup order (BUG-F17)', () => {
      const collected = (method: string) =>
        body({
          sellerOrders: [
            {
              ...body().sellerOrders[0]!,
              fulfilment: 'delivered',
              deliveredAt: '2026-10-21T05:00:00.000Z',
              deliveryMethod: method,
            },
          ],
        });

      it('says Collected, not Delivered, and shows no delivery address', async () => {
        const order = accountOrderOf(
          collected('pickup'),
          LABELS,
          'Jo Citizen: 1 Main St',
        ) as AccountOrder;
        renderLive([], <OrderDetails reference={ORDER} order={order} />);
        const page = await mainWithContent();
        expect(within(page).getAllByText('Collected').length).toBeGreaterThan(1);
        expect(within(page).queryByText('Delivered')).toBeNull();
        expect(within(page).queryByText('Delivered to')).toBeNull();
        expect(within(page).queryByText(/Delivered Oct/u)).toBeNull();
        expect(within(page).getByText(/Collected Oct/u)).toBeTruthy();
      });

      it('keeps Delivered and the address for a courier order', async () => {
        const order = accountOrderOf(
          collected('instant'),
          LABELS,
          'Jo Citizen: 1 Main St',
        ) as AccountOrder;
        renderLive([], <OrderDetails reference={ORDER} order={order} />);
        const page = await mainWithContent();
        expect(within(page).getAllByText('Delivered').length).toBeGreaterThan(0);
        expect(within(page).getByText('Delivered to')).toBeTruthy();
      });
    });

    it('shows the five delivery steps for a courier part', async () => {
      const order = accountOrderOf(body(), LABELS, '') as AccountOrder;
      renderLive([], <OrderDetails reference={ORDER} order={order} />);
      const page = await mainWithContent();
      const steps = within(within(page).getByRole('list', { name: 'Delivery progress' }))
        .getAllByRole('listitem')
        .map((li) => li.textContent);
      expect(steps).toEqual(['Placed', 'Accepted', 'Ready', 'Out for delivery', 'Delivered']);
    });

    it('shows a locked code with the lock, and Get a new code shows the code the API answered', async () => {
      answers[renew] = {
        status: 200,
        body: { sellerId: SELLER, code: '5180', attemptsLeft: 5, locked: false },
      };
      const order = accountOrderOf(
        pickupBody({ attemptsLeft: 0, locked: true }),
        LABELS,
        '',
      ) as AccountOrder;
      renderLive([], <OrderDetails reference={ORDER} order={order} />);
      const page = await mainWithContent();
      expect(await within(page).findByText(/this code is locked/)).toBeTruthy();
      fireEvent.click(within(page).getByRole('button', { name: 'Get a new code' }));
      expect(
        await within(page).findByText('New code ready. The old one no longer works.'),
      ).toBeTruthy();
      expect(shownCode(page)).toBe('5 1 8 0');
      expect(within(page).queryByText(/this code is locked/)).toBeNull();
      const sent = calls.filter((c) => `${c.method} ${c.path}` === renew);
      expect(sent).toEqual([{ method: 'POST', path: sent[0]!.path, body: {} }]);
    });

    it('keeps a code the buyer renewed when an older read of the orders arrives afterwards', async () => {
      answers[renew] = {
        status: 200,
        body: { sellerId: SELLER, code: '5180', attemptsLeft: 5, locked: false },
      };
      const locked = () =>
        accountOrderOf(pickupBody({ attemptsLeft: 0, locked: true }), LABELS, '') as AccountOrder;
      function Probe() {
        const { orders, renewPickupCode } = useAccount();
        const [first] = orders;
        return (
          <div>
            <output aria-label="code">{first?.parts[0]?.pickup?.code ?? 'none'}</output>
            <button type="button" onClick={() => first && void renewPickupCode(first, SELLER)}>
              renew
            </button>
          </div>
        );
      }
      const view = (orders: readonly AccountOrder[]) => (
        <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
          <StoreProvider live initialLiveCart={null}>
            <main>
              <AccountArea source={{ ...sample, live: true, orders }}>
                <Probe />
              </AccountArea>
            </main>
          </StoreProvider>
        </NextIntlClientProvider>
      );
      const page = render(view([locked()]));
      expect((await screen.findByLabelText('code')).textContent).toBe('0427');
      fireEvent.click(screen.getByRole('button', { name: 'renew' }));
      await waitFor(() => expect(screen.getByLabelText('code').textContent).toBe('5180'));
      // A read made before the renewal arrives: the renewed code stays.
      page.rerender(view([locked()]));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(screen.getByLabelText('code').textContent).toBe('5180');
    });

    it('keeps the renewed code and its message when the page hands the card the same code again', async () => {
      answers[renew] = {
        status: 200,
        body: { sellerId: SELLER, code: '5180', attemptsLeft: 5, locked: false },
      };
      const read = () =>
        accountOrderOf(pickupBody({ attemptsLeft: 0, locked: true }), LABELS, '') as AccountOrder;
      const view = (order: AccountOrder) => (
        <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
          <StoreProvider live initialLiveCart={null}>
            <main>
              <AccountArea source={{ ...sample, live: true, orders: [] }}>
                <OrderDetails reference={ORDER} order={order} />
              </AccountArea>
            </main>
          </StoreProvider>
        </NextIntlClientProvider>
      );
      const page = render(view(read()));
      const main = await mainWithContent();
      fireEvent.click(await within(main).findByRole('button', { name: 'Get a new code' }));
      expect(
        await within(main).findByText('New code ready. The old one no longer works.'),
      ).toBeTruthy();
      // A re-read of the page (an older read: still the locked code) is a new object, same code.
      page.rerender(view(read()));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(within(main).getByText('New code ready. The old one no longer works.')).toBeTruthy();
      expect(shownCode(main)).toBe('5 1 8 0');
    });

    it.each([
      [409, 'ordering.fulfilment-conflict'],
      [404, 'ordering.order-not-found'],
    ])(
      'hides the old code and says so when the part has no code to renew any more (%i)',
      async (status, code) => {
        answers[renew] = { status, body: { code } };
        const order = accountOrderOf(pickupBody({}), LABELS, '') as AccountOrder;
        renderLive([], <OrderDetails reference={ORDER} order={order} />);
        const page = await mainWithContent();
        fireEvent.click(await within(page).findByRole('button', { name: 'Get a new code' }));
        expect(await within(page).findByText(/no code to renew any more/)).toBeTruthy();
        expect(within(page).queryByRole('img', { name: /^\d \d \d \d$/ })).toBeNull();
        expect(within(page).queryByRole('button', { name: 'Get a new code' })).toBeNull();
      },
    );

    it('keeps the code and says the renewal failed on a refused token (403)', async () => {
      answers[renew] = { status: 403, body: { code: 'access.denied' } };
      const order = accountOrderOf(pickupBody({}), LABELS, '') as AccountOrder;
      renderLive([], <OrderDetails reference={ORDER} order={order} />);
      const page = await mainWithContent();
      fireEvent.click(await within(page).findByRole('button', { name: 'Get a new code' }));
      expect(
        await within(page).findByText("We couldn't get a new code. Try again in a moment."),
      ).toBeTruthy();
      expect(shownCode(page)).toBe('0 4 2 7');
    });

    it('says the renewal failed when the API cannot be reached', async () => {
      answers[renew] = { status: 503, body: {} };
      const order = accountOrderOf(pickupBody({}), LABELS, '') as AccountOrder;
      renderLive([], <OrderDetails reference={ORDER} order={order} />);
      const page = await mainWithContent();
      fireEvent.click(await within(page).findByRole('button', { name: 'Get a new code' }));
      expect(
        await within(page).findByText("We couldn't get a new code. Try again in a moment."),
      ).toBeTruthy();
      expect(shownCode(page)).toBe('0 4 2 7');
    });

    it('shows the new code an admin issued when the page reads the order again', async () => {
      const first = accountOrderOf(pickupBody({}), LABELS, '') as AccountOrder;
      const view = renderLive([], <OrderDetails reference={ORDER} order={first} />);
      const page = await mainWithContent();
      expect(shownCode(page)).toBe('0 4 2 7');
      const reissued = accountOrderOf(pickupBody({ code: '9031' }), LABELS, '') as AccountOrder;
      view.rerender(
        <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
          <StoreProvider live initialLiveCart={null}>
            <main>
              <AccountArea source={{ ...sample, live: true, orders: [] }}>
                <OrderDetails reference={ORDER} order={reissued} />
              </AccountArea>
            </main>
          </StoreProvider>
        </NextIntlClientProvider>,
      );
      await waitFor(() => expect(shownCode(screen.getByRole('main'))).toBe('9 0 3 1'));
    });

    it('shows no code once the part was collected', async () => {
      const collected = body({
        sellerOrders: [
          {
            ...body().sellerOrders[0]!,
            fulfilment: 'delivered',
            deliveredAt: '2026-10-22T02:00:00.000Z',
            deliveryMethod: 'pickup',
            shipping: aud('0'),
          },
        ],
        pickupCodes: [],
      });
      renderLive(
        [],
        <OrderDetails
          reference={ORDER}
          order={accountOrderOf(collected, LABELS, '') as AccountOrder}
        />,
      );
      const page = await mainWithContent();
      expect(await within(page).findByText('Order MP-7K3D-9QXA')).toBeTruthy();
      expect(within(page).queryByText(/Pickup code for/)).toBeNull();
    });
  });
});
