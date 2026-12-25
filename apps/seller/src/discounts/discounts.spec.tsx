// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/discounts',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { DiscountPage } from './discount-page.tsx';
import { NewDiscount } from './form/new-discount.tsx';
import { DiscountsView } from './discounts-view.tsx';
import {
  DISCOUNT_STATUSES,
  DISCOUNT_TYPES,
  type DiscountCounts,
  type DiscountDetail,
  type DiscountRow,
} from './types.ts';

const call = vi.mocked(callApi);
const id = (n: string) => `0190a000-0000-7000-8000-0000000000${n}`;

const row = (n: string, patch: Partial<DiscountRow> = {}): DiscountRow => ({
  id: id(n),
  name: `Discount ${n}`,
  code: null,
  type: 'CART_DISCOUNT',
  segmentKind: null,
  packDate: null,
  status: 'ACTIVE',
  pausedBy: null,
  startsAt: '2026-11-01T00:00:00Z',
  endsAt: '2026-11-30T00:00:00Z',
  usesCount: 1204,
  createdAt: '2026-10-28T00:00:00Z',
  currency: 'AUD',
  budgetMinor: '200000',
  spentMinor: '168000',
  budgetUse: { percent: 84, level: 'warning' },
  ...patch,
});
const ROWS = [
  row('a1', { name: 'Spring 15% off', code: 'SPRING15', type: 'CART_CODE' }),
  row('a2', {
    name: 'Honey sale',
    type: 'SELLER_SALE',
    status: 'PAUSED',
    pausedBy: 'ADMIN',
    endsAt: null,
    budgetMinor: null,
    spentMinor: '0',
    budgetUse: null,
  }),
  row('a3', { name: 'Bread bundle', type: 'BUNDLE', status: 'PAUSED', pausedBy: 'SELLER' }),
  row('a4', { name: 'Invite discount', type: 'CUSTOMER_GROUP' }),
  row('a5', { name: 'Half price', type: 'SELLER_SALE', status: 'REJECTED' }),
];
const COUNTS: DiscountCounts = {
  counts: { all: 12, active: 5, scheduled: 1, paused: 2, waiting: 3, ended: 1 },
  budgetWarnings: 2,
};

const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const no = (status: number, code: string) => ({
  ok: false as const,
  failure: { status, code },
});
type Answer = ReturnType<typeof ok> | ReturnType<typeof no>;

/** Answers the reads of the list; a command goes to `command`. */
function answers(
  rows: readonly DiscountRow[],
  command: (path: string) => Answer = () => ok({}),
  counts: DiscountCounts = COUNTS,
) {
  call.mockImplementation((method, path) => {
    const target = String(path);
    if (method !== 'GET') return Promise.resolve(command(target));
    if (target.startsWith('lists/')) return Promise.resolve(ok({ items: [] }));
    if (target.includes('/counts')) return Promise.resolve(ok(counts));
    return Promise.resolve(
      ok({
        items: rows,
        total: rows.length,
        page: 1,
        pageSize: 25,
        paging: 'pages',
        hasNext: false,
      }),
    );
  });
}
const commands = () => call.mock.calls.filter(([method]) => method !== 'GET');
const reads = (part: string) => call.mock.calls.filter(([, path]) => String(path).includes(part));

const wrap = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider
      locale="en-AU"
      messages={messages}
      timeZone="UTC"
      // A text that is missing, or that misses a value, fails the test that shows it.
      onError={(error) => {
        throw error;
      }}
    >
      <div id="mp-page-actions" />
      {node}
    </NextIntlClientProvider>,
  );
const list = () =>
  wrap(
    <DiscountsView
      csrfToken="csrf-1"
      paging="pages"
      accountId="acc-1"
      marketId="AU"
      timeZone="Australia/Brisbane"
    />,
  );
const openMenu = async (name: string) => {
  fireEvent.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
  const items = screen.getAllByRole('menuitem').map((item) => item.textContent);
  return items;
};
const closeMenu = () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' });

beforeEach(() => {
  call.mockReset();
  router.push.mockReset();
  window.localStorage.clear();
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(cleanup);

describe('the Discounts list', () => {
  it('shows the tabs with counts, and per discount its state, uses and budget', async () => {
    answers(ROWS);
    list();
    const first = (await screen.findByRole('link', { name: 'Spring 15% off' })).closest('tr')!;
    for (const tab of ['Active', 'Scheduled', 'Paused', 'Waiting', 'Ended']) {
      expect(screen.getAllByRole('button', { name: new RegExp(`^${tab}`) }).length).toBeGreaterThan(
        0,
      );
    }
    expect(first.textContent).toContain('SPRING15');
    expect(first.textContent).toContain('1,204');
    expect(first.textContent).toContain('$1,680.00 of $2,000.00');
    expect(within(first).getByRole('progressbar').getAttribute('aria-valuetext')).toBe(
      '84% used, running low',
    );
    const paused = screen.getByRole('link', { name: 'Honey sale' }).closest('tr')!;
    expect(paused.textContent).toContain('by Mondapac');
    expect(paused.textContent).toContain('no end');
  });

  it('warns about budgets near their end, and the quick filter asks for exactly those', async () => {
    answers(ROWS);
    list();
    expect(
      await screen.findByText('2 discounts have used at least 80% of their budget'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Budget low or used up' }));
    await waitFor(() => {
      expect(reads('list?').at(-1)?.[1]).toContain('budget=warning');
      expect(reads('/counts').at(-1)?.[1]).toBe('promotions/seller/list/counts?budget=warning');
    });
  });

  it('offers per row only what its state and type allow', async () => {
    answers(ROWS);
    list();
    expect(await openMenu('Spring 15% off')).toEqual(['View', 'Edit', 'Duplicate', 'Pause…']);
    closeMenu();
    // Mondapac paused it: the seller cannot resume it.
    expect(await openMenu('Honey sale')).toEqual(['View', 'Edit', 'Duplicate']);
    closeMenu();
    expect(await openMenu('Bread bundle')).toEqual(['View', 'Edit', 'Duplicate', 'Resume…']);
    closeMenu();
    // Its form is on Settings, Exclusive perks.
    expect(await openMenu('Invite discount')).toEqual(['View', 'Pause…']);
    closeMenu();
    expect(await openMenu('Half price')).toEqual(['View', 'Duplicate']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
    expect(router.push).toHaveBeenCalledWith(`/discounts/new?from=${id('a5')}`);
  });

  it('pauses only after the dialog that names the discount, and reads the list again', async () => {
    answers(ROWS);
    list();
    await openMenu('Spring 15% off');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pause…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pause “Spring 15% off”?' });
    expect(commands()).toHaveLength(0);
    const before = reads('list?').length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Pause discount' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(commands()).toEqual([
      ['POST', `promotions/seller/promotions/${id('a1')}/pause`, undefined, 'csrf-1'],
    ]);
    await waitFor(() => expect(reads('list?').length).toBeGreaterThan(before));
  });

  it('says why a discount cannot be resumed, and keeps the dialog', async () => {
    answers(ROWS, () => no(409, 'promotions.too-many-active'));
    list();
    await openMenu('Bread bundle');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Resume…' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Resume discount' }));
    expect(
      await screen.findByText(/You already have as many active discounts as your market allows/),
    ).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('pauses the ticked discounts one by one, leaves out what is not running, names a failure', async () => {
    answers(ROWS, (path) => (path.includes(id('a4')) ? no(503, 'promotions.unavailable') : ok({})));
    list();
    for (const name of ['Spring 15% off', 'Honey sale', 'Invite discount']) {
      fireEvent.click(await screen.findByRole('checkbox', { name: `Select ${name}` }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Pause…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pause 2 discounts?' });
    expect(dialog.textContent).toContain('1 ticked discount is not running or scheduled');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Pause now' }));
    expect((await within(dialog).findByText(/1 discount was paused\./)).textContent).toContain(
      '1 could not be paused',
    );
    expect(within(dialog).getByRole('listitem').textContent).toContain('Invite discount');
    expect(commands().map(([, path]) => path)).toEqual([
      `promotions/seller/promotions/${id('a1')}/pause`,
      `promotions/seller/promotions/${id('a4')}/pause`,
    ]);
  });

  it('asks what to create when there is no discount yet', async () => {
    answers([], undefined, { counts: { all: 0 }, budgetWarnings: 0 });
    list();
    fireEvent.click(await screen.findByRole('button', { name: 'New discount' }));
    const dialog = screen.getByRole('dialog', { name: 'New discount' });
    const links = within(dialog).getAllByRole('link');
    expect(links).toHaveLength(8);
    expect(links[0]?.getAttribute('href')).toBe('/discounts/new?type=SELLER_SALE');
    expect(screen.queryByText(/at least 80%/)).toBeNull();
  });

  it('offers a gift with purchase only where the Market has them on', async () => {
    call.mockResolvedValue(ok({ gifts: true, shopCustomerGroups: false, nearExpirySale: false }));
    wrap(<NewDiscount />);
    fireEvent.click(screen.getByRole('button', { name: 'New discount' }));
    const link = await screen.findByRole('link', { name: /^Gift with purchase/ });
    expect(link.getAttribute('href')).toBe('/discounts/new?type=GIFT_WITH_PURCHASE');
    expect(screen.queryByRole('link', { name: /^(Near-expiry|New customers)/ })).toBeNull();
    expect(call).toHaveBeenCalledWith('GET', 'promotions/seller/form-options');
  });
});

const detail = (patch: Partial<DiscountDetail> = {}): DiscountDetail => ({
  id: id('a1'),
  type: 'CART_CODE',
  name: 'Spring 15% off',
  code: 'SPRING15',
  displayStatus: 'ACTIVE',
  pausedBy: null,
  rejection: null,
  combinable: true,
  startsAt: '2026-11-01T00:00:00Z',
  endsAt: null,
  createdAt: '2026-10-28T00:00:00Z',
  updatedAt: '2026-10-28T00:00:00Z',
  currency: 'AUD',
  reward: { kind: 'PERCENT', bps: 1500, amountMinor: null },
  minSpendMinor: '6000',
  capMinor: '3000',
  maxPerOrderMinor: null,
  budgetMinor: '200000',
  budgetUse: { percent: 84, level: 'warning' },
  maxTotalUses: null,
  maxUsesPerCustomer: 1,
  hours: null,
  productIds: [],
  categoryIds: [],
  brandIds: [],
  buyQty: null,
  getQty: null,
  giftProductId: null,
  groupQty: null,
  bundleItems: [],
  maxRepeatsPerOrder: null,
  flash: null,
  segment: null,
  usesCount: 312,
  spentMinor: '168040',
  ...patch,
});
const page = (discount: DiscountDetail, canReadProducts = true) =>
  wrap(
    <DiscountPage
      initial={discount}
      marketId="AU"
      canReadProducts={canReadProducts}
      csrfToken="csrf-1"
      timeZone="Australia/Brisbane"
    />,
  );

describe('the page of one discount', () => {
  it('says what it does, what it has cost and what is left of its budget', () => {
    page(detail());
    expect(screen.getByRole('heading', { level: 1, name: 'Spring 15% off' })).toBeTruthy();
    expect(screen.getByText(/15% off .* with the code SPRING15\./)).toBeTruthy();
    expect(screen.getByText('312')).toBeTruthy();
    expect(screen.getByText('$1,680.40')).toBeTruthy();
    expect(screen.getByText(/84% of the budget is used/)).toBeTruthy();
    expect(screen.queryByText(/in the cart only/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Edit' }).getAttribute('href')).toBe(
      `/discounts/${id('a1')}/edit`,
    );
  });

  it('says that it waits, was not approved, or was paused by Mondapac, and offers only what works', () => {
    page(detail({ displayStatus: 'PENDING_APPROVAL' }));
    expect(screen.getByText(/Buyers do not get it until it is approved/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Pause…' })).toBeNull();
    cleanup();
    page(detail({ displayStatus: 'REJECTED' }));
    expect(screen.getByText(/Mondapac did not approve this discount/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Duplicate' })).toBeTruthy();
    cleanup();
    page(detail({ displayStatus: 'PAUSED', pausedBy: 'ADMIN' }));
    expect(screen.getByText(/You cannot resume it yourself/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Resume…' })).toBeNull();
    cleanup();
    page(detail({ displayStatus: 'PAUSED', pausedBy: 'SELLER' }));
    expect(screen.getByRole('button', { name: 'Resume…' })).toBeTruthy();
  });

  it('says why Mondapac did not approve it, with the note', () => {
    const rejection = { reason: 'WRONG_PRODUCTS', note: 'Leave the honey out.' };
    page(detail({ displayStatus: 'REJECTED', rejection }));
    expect(screen.getByText('Reason: Wrong products')).toBeTruthy();
    expect(screen.getByText('Note from Mondapac: Leave the honey out.')).toBeTruthy();
    cleanup();
    page(detail({ displayStatus: 'REJECTED', rejection: { reason: 'NEWER', note: null } }));
    expect(screen.getByText('Reason: Other')).toBeTruthy();
    expect(screen.queryByText(/Note from Mondapac/)).toBeNull();
  });

  it('names the products, and says which one is gone from the store', async () => {
    call.mockResolvedValue(
      ok({
        items: [
          {
            productId: id('b1'),
            sellerSku: 'HONEY',
            product: { name: 'Raw honey 500 g', productCode: 'P1', primaryImageId: null },
          },
        ],
        hasNext: false,
      }),
    );
    page(
      detail({
        type: 'BUNDLE',
        code: null,
        bundleItems: [
          { productId: id('b1'), quantity: 2 },
          { productId: id('b2'), quantity: 1 },
        ],
      }),
    );
    expect((await screen.findByText(/Raw honey 500 g/)).textContent).toContain('× 2');
    expect(await screen.findByText('Product no longer in your store')).toBeTruthy();
    expect(screen.getByText(/a set of 3 units \(2 products\) bought together/)).toBeTruthy();
    expect(reads('productIds=')).toHaveLength(1);
  });

  it.each([
    [{ categoryIds: [id('c1')] }, '1 chosen category, with the categories under it'],
    [{ brandIds: [id('c1'), id('c2')] }, '2 chosen brands'],
  ])('shows one for whole categories or brands, and does not edit or copy it', (goods, words) => {
    page(detail(goods));
    expect(screen.getByText(words)).toBeTruthy();
    expect(screen.queryByText('All your products')).toBeNull();
    expect(screen.getByText(/can't edit or duplicate it here yet/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Duplicate' })).toBeNull();
    expect(screen.getByRole('button', { name: /Pause/ })).toBeTruthy();
  });

  it('asks for no product without the right to read them', () => {
    page(detail({ type: 'SELLER_SALE', productIds: [id('b1')] }), false);
    expect(call).not.toHaveBeenCalled();
    expect(screen.getByText('1 chosen product')).toBeTruthy();
  });

  it('names a near-expiry sale and a discount for some customers for what they are', () => {
    page(
      detail({
        type: 'FLASH_SALE',
        code: null,
        flash: {
          unitLimit: 12,
          timeZone: 'UTC',
          packDate: { kind: 'BEST_BEFORE', date: '2026-12-31' },
        },
      }),
    );
    expect(screen.getByText('Near-expiry sale')).toBeTruthy();
    expect(screen.getByText('Best before')).toBeTruthy();
    expect(screen.getByText('31 Dec 2026')).toBeTruthy();
    cleanup();
    page(
      detail({
        type: 'CUSTOMER_GROUP',
        code: null,
        segment: { kind: 'SELLER_RETURNING', minDaysSinceLastOrder: 60 },
      }),
    );
    expect(
      screen.getByText(
        '15% off for customers who last ordered from your store 60 days ago or longer.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Edit' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Open Exclusive perks' })).toBeNull();
  });

  it('sends an exclusive perk to its own settings page', () => {
    page(detail({ type: 'CASHBACK', code: null }));
    expect(screen.getByRole('link', { name: 'Open Exclusive perks' }).getAttribute('href')).toBe(
      '/settings/exclusive-perks',
    );
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Duplicate' })).toBeNull();
  });

  it('shows the new state after a pause', async () => {
    call.mockImplementation((method) =>
      Promise.resolve(
        ok(method === 'GET' ? detail({ displayStatus: 'PAUSED', pausedBy: 'SELLER' }) : {}),
      ),
    );
    page(detail());
    fireEvent.click(screen.getByRole('button', { name: 'Pause…' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Pause discount' }));
    expect(await screen.findByRole('button', { name: 'Resume…' })).toBeTruthy();
  });

  it('has its words for every type and state', () => {
    for (const type of DISCOUNT_TYPES) {
      page(
        detail({
          type,
          buyQty: 2,
          getQty: 1,
          groupQty: 3,
          maxPerOrderMinor: '500',
          maxRepeatsPerOrder: 2,
        }),
        false,
      );
      cleanup();
    }
    for (const displayStatus of DISCOUNT_STATUSES) {
      page(detail({ displayStatus }));
      cleanup();
    }
  });
});
