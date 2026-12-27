// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toaster } from '@mondapac/ui';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/promotions',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { problemOf } from './promotion-commands.ts';
import { PromotionPage, promotionTabs } from './promotion-page.tsx';
import { ruleRows, ruleSentences, type RuleWords } from './promotion-rule.ts';
import { PromotionsView } from './promotions-view.tsx';
import type { PromotionCounts, PromotionDetail, PromotionRow } from './types.ts';

const call = vi.mocked(callApi);
const ZONE = 'Australia/Brisbane';
const id = (n: string) => `0190a000-0000-7000-8000-0000000000${n}`;
const SELLER = { id: id('51'), storeName: 'Kuraby Fresh Halal' };

const row = (n: string, patch: Partial<PromotionRow> = {}): PromotionRow => ({
  id: id(n),
  name: `Promotion ${n}`,
  code: null,
  type: 'CART_DISCOUNT',
  status: 'ACTIVE',
  pausedBy: null,
  testMode: false,
  seller: null,
  openReviewId: null,
  startsAt: '2026-11-01T00:00:00Z',
  endsAt: '2026-11-30T00:00:00Z',
  usesCount: 1204,
  createdAt: '2026-10-28T00:00:00Z',
  money: {
    funding: 'PLATFORM',
    currency: 'AUD',
    budgetMinor: '200000',
    spentMinor: '168000',
    budgetUse: { percent: 84, level: 'warning' },
  },
  ...patch,
});
const ROWS = [
  row('a1', { name: 'Spring 15% off', code: 'SPRING15', type: 'CART_CODE', testMode: true }),
  row('a2', {
    name: 'Honey sale',
    type: 'SELLER_SALE',
    status: 'PAUSED',
    pausedBy: 'ADMIN',
    seller: SELLER,
    endsAt: null,
    money: {
      funding: 'SELLER',
      currency: 'AUD',
      budgetMinor: null,
      spentMinor: '0',
      budgetUse: null,
    },
  }),
  row('a3', { name: 'Old cart', status: 'ENDED' }),
];
const COUNTS: PromotionCounts = {
  counts: { all: 42, active: 18, scheduled: 5, paused: 3, 'needs-review': 4, ended: 12 },
  budgetWarnings: 2,
  testMode: true,
};

const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const no = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
type Answer = ReturnType<typeof ok> | ReturnType<typeof no>;

/** Answers the reads of the list; a command goes to `command`. */
function answers(
  rows: readonly PromotionRow[],
  command: (method: string, path: string) => Answer = () => ok({}),
  counts: PromotionCounts = COUNTS,
) {
  call.mockImplementation((method, path) => {
    const target = String(path);
    if (method !== 'GET') return Promise.resolve(command(method, target));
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
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <div id="mp-page-actions" />
      {node}
      <Toaster labels={{ region: 'Action notifications', close: 'Close notification' }} />
    </NextIntlClientProvider>,
  );
const list = (manager = true, canOpenSellers = true) =>
  wrap(
    <PromotionsView
      manager={manager}
      canOpenSellers={canOpenSellers}
      ruleNames={{ products: true, brands: true, collections: true, customers: true }}
      csrfToken="csrf-1"
      paging="pages"
      accountId="acc-1"
      marketId="AU"
      zone={ZONE}
    />,
  );
const headers = () => screen.getAllByRole('columnheader').map((cell) => cell.textContent);
const openMenu = async (name: string) => {
  fireEvent.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
  return screen.getAllByRole('menuitem').map((item) => item.textContent);
};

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

describe('the Promotions list', () => {
  it('shows a manager the tabs with counts, the money and what each promotion is', async () => {
    answers(ROWS);
    list();
    await screen.findByRole('link', { name: 'Spring 15% off' });
    for (const tab of ['Active', 'Scheduled', 'Paused', 'Needs review', 'Ended']) {
      expect(screen.getAllByRole('button', { name: new RegExp(`^${tab}`) }).length).toBeGreaterThan(
        0,
      );
    }
    expect(headers()).toEqual(
      expect.arrayContaining([
        'Promotion',
        'Type',
        'Created by',
        'Funding',
        'Status',
        'Runs',
        'Uses',
        'Budget used',
      ]),
    );
    const first = screen.getByRole('link', { name: 'Spring 15% off' }).closest('tr')!;
    expect(first.textContent).toContain('SPRING15');
    expect(first.textContent).toContain('Test');
    expect(first.textContent).toContain('1,204');
    expect(first.textContent).toContain('$1,680.00 of $2,000.00');
    expect(within(first).getByRole('progressbar').getAttribute('aria-valuetext')).toBe(
      '84% used, running low',
    );
    const second = screen.getByRole('link', { name: 'Honey sale' }).closest('tr')!;
    expect(second.textContent).toContain('Kuraby Fresh Halal');
    expect(second.textContent).toContain('by admin');
    expect(second.textContent).toContain('no end');
    expect(within(second).queryByRole('progressbar')).toBeNull();
  });

  it('warns about budgets near their end, and the quick filter asks for exactly those', async () => {
    answers(ROWS);
    list();
    expect(
      await screen.findByText('2 promotions have used at least 80% of their budget'),
    ).toBeTruthy();
    expect(screen.getByText(/test mode for platform-funded offers/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Budget low or used up' }));
    await waitFor(() => {
      expect(reads('list?').at(-1)?.[1]).toContain('budget=warning');
      expect(reads('/counts').at(-1)?.[1]).toBe('promotions/admin/list/counts?budget=warning');
    });
  });

  it('says nothing above the list when no budget is near its end and no test mode runs', async () => {
    answers(ROWS, undefined, { ...COUNTS, budgetWarnings: 0, testMode: false });
    list();
    await screen.findByRole('link', { name: 'Honey sale' });
    await waitFor(() => expect(reads('/counts')).not.toHaveLength(0));
    expect(screen.queryByText(/at least 80%/)).toBeNull();
    expect(screen.queryByText(/test mode for platform/)).toBeNull();
  });

  it('shows a viewer no money, no review tab, no page and no command', async () => {
    answers(
      ROWS.map((item) => ({ ...item, money: null })),
      undefined,
      { counts: { all: 42 }, budgetWarnings: null, testMode: false },
    );
    list(false, false);
    expect(await screen.findByText('Spring 15% off')).toBeTruthy();
    expect(headers()).not.toContain('Funding');
    expect(headers()).not.toContain('Budget used');
    expect(screen.queryByRole('link', { name: 'Spring 15% off' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Needs review/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Budget low or used up' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
    // No row has an action, so there is no empty column for them.
    expect(headers()).not.toContain('Actions');
    expect(screen.queryByText(/\$/)).toBeNull();
  });

  it('offers per row only what its state and owner allow', async () => {
    answers(ROWS);
    list();
    expect(await openMenu('Spring 15% off')).toEqual([
      'View',
      'Edit',
      'Duplicate',
      'Pause…',
      'Change budget…',
    ]);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(await openMenu('Honey sale')).toEqual(['View', 'Resume…', 'Open seller']);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(await openMenu('Old cart')).toEqual(['View', 'Edit', 'Duplicate']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
    expect(router.push).toHaveBeenCalledWith(`/promotions/new?from=${id('a3')}`);
  });

  it('pauses only after the dialog that names the promotion, and reads the list again', async () => {
    answers(ROWS);
    list();
    await openMenu('Spring 15% off');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pause…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pause “Spring 15% off”?' });
    expect(dialog.textContent).toContain('Orders already placed keep their discount.');
    expect(commands()).toHaveLength(0);
    await waitFor(() =>
      expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' })),
    );
    const before = reads('list?').length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Pause promotion' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(commands()).toEqual([
      ['POST', `promotions/admin/promotions/${id('a1')}/pause`, {}, 'csrf-1'],
    ]);
    await waitFor(() => expect(reads('list?').length).toBeGreaterThan(before));
  });

  it('says a promotion changed meanwhile, and Reload reads the list again', async () => {
    answers(ROWS, () => no(409, 'promotions.invalid-state'));
    list();
    await openMenu('Honey sale');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Resume…' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Resume promotion' }));
    expect(
      await screen.findByText(
        'This promotion changed while you were looking. Reload to see the latest.',
      ),
    ).toBeTruthy();
    const before = reads('list?').length;
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(reads('list?').length).toBeGreaterThan(before));
  });

  it('pauses the ticked promotions one by one, leaves out what is not running, names a failure', async () => {
    answers([...ROWS, row('a4', { name: 'Free delivery', type: 'FREE_SHIPPING' })], (_m, path) =>
      path.includes(id('a4')) ? no(503, 'promotions.unavailable') : ok({}),
    );
    list();
    for (const name of ['Spring 15% off', 'Honey sale', 'Free delivery']) {
      fireEvent.click(await screen.findByRole('checkbox', { name: `Select ${name}` }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Pause…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pause 2 promotions?' });
    expect(dialog.textContent).toContain('1 ticked promotion is not running or scheduled');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Pause now' }));
    expect((await within(dialog).findByText(/1 promotion was paused\./)).textContent).toContain(
      '1 could not be paused',
    );
    expect(within(dialog).getByRole('listitem').textContent).toContain('Free delivery');
    expect(commands().map(([, path]) => path)).toEqual([
      `promotions/admin/promotions/${id('a1')}/pause`,
      `promotions/admin/promotions/${id('a4')}/pause`,
    ]);
  });
});

const detail = (patch: Partial<PromotionDetail> = {}): PromotionDetail => ({
  id: id('a1'),
  type: 'CART_CODE',
  name: 'Spring 15% off',
  code: 'SPRING15',
  displayStatus: 'ACTIVE',
  pausedBy: null,
  testMode: false,
  specialCampaign: false,
  funding: 'PLATFORM',
  platformSplitBps: null,
  seller: null,
  openReviewId: null,
  openApproval: null,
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
  collectionIds: [],
  sellerIds: [],
  zones: [],
  tiers: [],
  buyQty: null,
  getQty: null,
  giftProductId: null,
  groupQty: null,
  bundleItems: [],
  maxRepeatsPerOrder: null,
  flash: null,
  segment: null,
  refereeRewardMinor: null,
  usage: {
    usesCount: 312,
    spentMinor: '168040',
    sellerShareMinor: '0',
    platformShareMinor: '168040',
  },
  ...patch,
});
const page = (promotion: PromotionDetail, tab?: string) =>
  wrap(
    <PromotionPage
      initial={promotion}
      initialTab={tab}
      gates={{
        sellers: true,
        customers: true,
        orders: true,
        approve: true,
        products: true,
        brands: true,
        collections: true,
      }}
      csrfToken="csrf-1"
      zone={ZONE}
    />,
  );

describe('the page of one promotion', () => {
  it('says what it does, who paid, how much of the budget is used, and warns near its end', () => {
    page(detail());
    expect(screen.getByRole('heading', { level: 1, name: 'Spring 15% off' })).toBeTruthy();
    expect(screen.getByText('15% off the cart with the code SPRING15.')).toBeTruthy();
    expect(
      screen.getByText('84% of the budget is used. It stops on its own at 100%.'),
    ).toBeTruthy();
    expect(screen.getByText('312')).toBeTruthy();
    expect(screen.getAllByText('$1,680.40')).toHaveLength(2);
    expect(screen.getByText('No end')).toBeTruthy();
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Overview',
      'Activity',
    ]);
  });

  it('names the category and the customer group it is for, once they are read', async () => {
    const category = (id: string, name: string) => ({ id, name, parentId: null });
    call.mockImplementation((_method, path) =>
      Promise.resolve(
        path === 'catalog/categories'
          ? ok({ categories: [category('c-1', 'Dairy'), category('c-2', 'Bakery')] })
          : ok({ items: [{ groupId: 'g-1', name: 'Staff' }] }),
      ),
    );
    page(
      detail({
        categoryIds: ['c-1', 'c-2'],
        segment: { kind: 'MANUAL_GROUP', minDaysSinceLastOrder: null, groupId: 'g-1' },
      }),
    );
    // Until the names are there, how many.
    expect(screen.getByText(/^2 chosen categories, with/)).toBeTruthy();
    expect(
      await screen.findByText('2 categories: Dairy, Bakery, with the categories under them'),
    ).toBeTruthy();
    expect(
      await screen.findByText(
        '15% off the chosen products in the cart with the code SPRING15, only for customers in the group “Staff”.',
      ),
    ).toBeTruthy();
  });

  it('says that a seller code takes money off the products of the store only', () => {
    page(detail({ funding: 'SELLER', seller: SELLER }));
    expect(
      screen.getByText('15% off the store’s products in the cart with the code SPRING15.'),
    ).toBeTruthy();
    expect(screen.getByText('Any product of this store')).toBeTruthy();
  });

  it('shows a seller promotion with its seller and without a budget command', () => {
    page(
      detail({
        type: 'SELLER_SALE',
        code: null,
        funding: 'SELLER',
        seller: SELLER,
        budgetMinor: null,
        budgetUse: null,
      }),
    );
    expect(screen.getByRole('link', { name: 'Open seller' }).getAttribute('href')).toBe(
      `/sellers/${SELLER.id}`,
    );
    expect(screen.getByText('Sale · Kuraby Fresh Halal')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Change budget…' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Pause…' })).toBeTruthy();
  });

  it('sends the reward for inviting a friend to its own page, but not an older referral promotion', () => {
    const referral = { type: 'REFERRAL', code: null, refereeRewardMinor: '700' } as const;
    page(detail({ ...referral, budgetMinor: null, budgetUse: null }));
    expect(screen.getByRole('link', { name: 'Open Buyer referral' }).getAttribute('href')).toBe(
      '/buyer-referral',
    );
    expect(screen.queryByRole('button', { name: 'Pause…' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change budget…' })).toBeNull();
    cleanup();
    page(detail(referral));
    expect(screen.queryByRole('link', { name: 'Open Buyer referral' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Pause…' })).toBeTruthy();
    cleanup();
    page(detail({ ...referral, displayStatus: 'PAUSED' }));
    expect(screen.queryByRole('button', { name: 'Resume…' })).toBeNull();
  });

  it('shows what one buyer can get while it waits, and lets another admin approve or decline it', async () => {
    const waiting = detail({
      displayStatus: 'PENDING_APPROVAL',
      openApproval: {
        id: id('e1'),
        worthMinor: '3000',
        limitMinor: '2000',
        togetherMinor: '3000',
        togetherLimitMinor: '20000',
        raisedBudgetMinor: null,
        requestedAt: '2026-10-28T00:00:00Z',
        requestedByLabel: 'Ann',
        isOwnRequest: false,
      },
    });
    call.mockImplementation((method) => Promise.resolve(method === 'GET' ? ok(detail()) : ok({})));
    page(waiting);
    expect(screen.getByText(/One buyer can get up to \$30\.00 .* is \$20\.00\./)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Decline…' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Approve…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(screen.queryByText('Waiting for a second admin')).toBeNull());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `promotions/admin/promotion-approvals/${id('e1')}/approve`,
      {},
      'csrf-1',
    );
    cleanup();
    page({ ...waiting, openApproval: { ...waiting.openApproval!, isOwnRequest: true } });
    expect(screen.queryByRole('button', { name: 'Approve…' })).toBeNull();
    expect(screen.getByText(/another Platform Administrator has to decide/)).toBeTruthy();
    cleanup();
    page(
      detail({
        openApproval: {
          ...waiting.openApproval!,
          worthMinor: '1500',
          togetherMinor: '21500',
          raisedBudgetMinor: '400000',
        },
      }),
    );
    expect(screen.getByText('A larger budget waits for a second admin')).toBeTruthy();
    expect(
      screen.getByText(/up to \$215\.00 .* is \$200\.00 a month\. .* \$4,000\.00/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Decline…' }));
    expect(screen.getByText(/keeps the budget it has/)).toBeTruthy();
    cleanup();
    page(detail({ displayStatus: 'REJECTED' }));
    expect(screen.getByText('Declined by a second admin')).toBeTruthy();
  });

  it('says that a larger budget waits when the answer still shows the old one', async () => {
    call.mockImplementation((method) =>
      Promise.resolve(ok(method === 'GET' ? detail() : { budgetMinor: '200000' })),
    );
    page(detail());
    fireEvent.click(screen.getByRole('button', { name: 'Change budget…' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'New total budget (AUD)' }), {
      target: { value: '4000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save budget' }));
    expect(await screen.findByText(/waits for a second admin/)).toBeTruthy();
  });

  it('refuses a budget below what is used, then saves minor units and reads the page again', async () => {
    call.mockImplementation((method) =>
      Promise.resolve(
        method === 'GET'
          ? ok(detail({ budgetMinor: '400000', budgetUse: { percent: 42, level: 'ok' } }))
          : ok({}),
      ),
    );
    page(detail());
    fireEvent.click(screen.getByRole('button', { name: 'Change budget…' }));
    const field = screen.getByRole('textbox', { name: 'New total budget (AUD)' });
    const save = screen.getByRole('button', { name: 'Save budget' });
    fireEvent.click(save);
    expect(screen.getByText('Enter the new budget.')).toBeTruthy();
    fireEvent.change(field, { target: { value: '1000' } });
    fireEvent.click(save);
    expect(
      screen.getByText('The budget cannot be less than the $1,680.40 already used.'),
    ).toBeTruthy();
    expect(commands()).toHaveLength(0);
    fireEvent.change(field, { target: { value: '4000' } });
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(commands()).toEqual([
      [
        'PUT',
        `promotions/admin/promotions/${id('a1')}/budget`,
        { budgetMinor: '400000' },
        'csrf-1',
      ],
    ]);
    expect(await screen.findByText('42% used')).toBeTruthy();
    expect(screen.queryByText(/It stops on its own at 100%/)).toBeNull();
  });

  it('tells that a higher budget of a shared campaign makes its sellers join again', () => {
    page(detail({ type: 'CO_FUNDED_CAMPAIGN', funding: 'CO_FUNDED', platformSplitBps: 5000 }));
    expect(screen.getByText('Platform 50%, sellers 50%')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Change budget…' }));
    const field = screen.getByRole('textbox', { name: 'New total budget (AUD)' });
    fireEvent.change(field, { target: { value: '1900' } });
    expect(screen.queryByText(/must join again/)).toBeNull();
    fireEvent.change(field, { target: { value: '3000' } });
    expect(screen.getByText(/must join again/)).toBeTruthy();
  });

  it('opens the tab of the address and shows who changed which term, by name', async () => {
    call.mockResolvedValue(
      ok({
        items: [
          {
            id: id('e2'),
            at: '2026-11-03T00:00:00Z',
            kind: 'budget-changed',
            byDisplayName: 'Ali R.',
            byKind: 'member',
            changes: [
              {
                field: 'budget',
                before: { amount: '100000', currency: 'AUD' },
                after: { amount: '200000', currency: 'AUD' },
              },
            ],
          },
          {
            id: id('e1'),
            at: '2026-10-28T00:00:00Z',
            kind: 'edited',
            byDisplayName: null,
            byKind: 'platform',
            changes: [
              { field: 'rewardBps', before: 1000, after: 1500 },
              { field: 'combinable', before: false, after: true },
              { field: 'goodsTarget', before: null, after: 'category' },
            ],
          },
        ],
        next: null,
      }),
    );
    page(detail(), 'activity');
    expect(await screen.findByText('Budget: $1,000.00 → $2,000.00')).toBeTruthy();
    expect(screen.getByText(/^Ali R\. · 3 Nov 2026/)).toBeTruthy();
    expect(screen.getByText('Percentage: 10% → 15%')).toBeTruthy();
    expect(screen.getByText('Combines with other discounts: No → Yes')).toBeTruthy();
    expect(screen.getByText('Applies to: Any product → Categories')).toBeTruthy();
  });

  it('counts unique codes, and pages the credits of a referral', async () => {
    call.mockResolvedValue(
      ok({
        total: 500,
        used: 120,
        uses: 130,
        maxUses: 1000,
        maxPerPromotion: 10000,
        maxPerBatch: 1000,
      }),
    );
    page(detail({ type: 'BATCH_CODE' }), 'codes');
    expect(await screen.findByText('870')).toBeTruthy();
    cleanup();
    const credit = (n: string, patch: object = {}) => ({
      id: id(n),
      kind: 'CASHBACK',
      recipientAccountId: id('c1'),
      orderId: id('d1'),
      amountMinor: '500',
      currency: 'AUD',
      status: 'GRANTED',
      failureCode: null,
      createdAt: '2026-11-03T00:00:00Z',
      settledAt: null,
      ...patch,
    });
    call.mockImplementation((_method, path) =>
      Promise.resolve(
        String(path).includes('cursor=next-1')
          ? ok({
              items: [credit('f2', { status: 'FAILED', failureCode: 'order-refunded' })],
              nextCursor: null,
            })
          : ok({ items: [credit('f1')], nextCursor: 'next-1' }),
      ),
    );
    page(detail({ type: 'CASHBACK' }), 'credits');
    fireEvent.click(await screen.findByRole('button', { name: 'Show older credits' }));
    expect(await screen.findByText('The order was refunded.')).toBeTruthy();
    expect(screen.getByText('Paid')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show older credits' })).toBeNull();
  });

  it('opens Edit and Duplicate for the platform’s own promotions, not for a seller’s', () => {
    page(detail());
    expect(screen.getByRole('link', { name: 'Edit' }).getAttribute('href')).toBe(
      `/promotions/${id('a1')}/edit`,
    );
    expect(screen.getByRole('link', { name: 'Duplicate' }).getAttribute('href')).toBe(
      `/promotions/new?from=${id('a1')}`,
    );
    cleanup();
    page(detail({ type: 'SELLER_SALE', code: null, funding: 'SELLER', seller: SELLER }));
    expect(screen.queryByRole('link', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Duplicate' })).toBeNull();
  });

  it('gives a type only the tabs it has', () => {
    const tabs = (type: PromotionDetail['type'], budgetMinor: string | null = '5000') =>
      promotionTabs({ type, budgetMinor });
    expect(tabs('BATCH_CODE')).toEqual(['overview', 'codes', 'activity']);
    expect(tabs('REFERRAL')).toEqual(['overview', 'credits', 'activity']);
    expect(tabs('CO_FUNDED_CAMPAIGN')).toEqual(['overview', 'sellers', 'activity']);
    expect(tabs('BATCH_CODE', null)).toEqual(['overview', 'activity']);
  });

  it('lets an admin only pause the promotion the platform keeps for the coupons of points', () => {
    page(detail({ type: 'BATCH_CODE', code: null, budgetMinor: null, budgetUse: null }));
    expect(screen.getByText(/The platform made this for the coupons buyers get/)).toBeTruthy();
    expect(
      screen.getByText('Coupons and free deliveries that buyers get for points.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pause…' })).toBeTruthy();
    for (const name of ['Edit', 'Duplicate']) {
      expect(screen.queryByRole('link', { name })).toBeNull();
    }
    expect(screen.queryByRole('button', { name: 'Change budget' })).toBeNull();
  });
});

describe('the rule in plain words', () => {
  // The key and its values, so the test reads which sentence a type picks.
  const words: RuleWords = {
    locale: 'en-AU',
    t: (key, values) => (values === undefined ? key : `${key}${JSON.stringify(values)}`),
    money: (minor) => `m${minor}`,
    percent: (bps) => `${bps / 100}%`,
    hours: (hours) => `${hours.weekdays.join('')} ${hours.timeZone}`,
    day: (date) => `d${date}`,
  };
  const said = (patch: Partial<PromotionDetail>) => ruleSentences(detail(patch), words).join('|');

  it('names tiers, free items, free delivery and both sides of a referral', () => {
    const whole = { kind: 'PERCENT', bps: 10_000, amountMinor: null } as const;
    const fixed = { kind: 'FIXED', bps: null, amountMinor: '500' } as const;
    expect(
      said({
        type: 'TIERED_CART',
        tiers: [
          { thresholdMinor: '5000', reward: fixed },
          { thresholdMinor: '9000', reward: fixed },
        ],
      }).match(/tier/g),
    ).toHaveLength(2);
    expect(said({ type: 'BUY_X_GET_Y', reward: whole, buyQty: 2, getQty: 1 })).toBe(
      'buy-get-free{"buy":2,"get":1}',
    );
    expect(said({ type: 'FREE_SHIPPING', reward: whole })).toBe('free-delivery');
    expect(said({ type: 'REFERRAL', reward: fixed, refereeRewardMinor: '700' })).toBe(
      'referral{"referrer":"m500","friend":"m700"}',
    );
    const segment = { kind: 'MANUAL_GROUP', minDaysSinceLastOrder: null, groupId: 'g' } as const;
    expect(said({ type: 'BATCH_CODE', segment })).toMatch(/^batch-code-group/);
    expect(said({ type: 'BATCH_CODE', segment: null })).toMatch(/^batch-code\{/);
    expect(said({ type: 'MULTI_BUY', reward: fixed, groupQty: 3 })).toBe(
      'multi-buy{"count":3,"price":"m500"}',
    );
  });

  it('names the customers of one store, and the date on the pack of a near-expiry sale', () => {
    const segment = (kind: 'SELLER_NEW' | 'SELLER_RETURNING', days: number | null) =>
      said({
        type: 'CUSTOMER_GROUP',
        segment: { kind, minDaysSinceLastOrder: days, groupId: null },
      });
    expect(segment('SELLER_NEW', null)).toMatch(/^segment\.SELLER_NEW/);
    expect(segment('SELLER_RETURNING', 60)).toMatch(/^segment\.SELLER_RETURNING.*"days":60/);
    const flash = { unitLimit: 20, timeZone: ZONE };
    const packDate = { kind: 'USE_BY', date: '2026-12-31' } as const;
    const rows = (sale: PromotionDetail['flash']) =>
      ruleRows(detail({ type: 'FLASH_SALE', flash: sale }), words)[0];
    expect(rows({ ...flash, packDate })).toEqual({ key: 'USE_BY', value: 'd2026-12-31' });
    expect(rows({ ...flash, packDate: null })?.key).toBe('min-spend');
  });

  it('shows both in words on the page', () => {
    page(
      detail({
        type: 'FLASH_SALE',
        seller: SELLER,
        funding: 'SELLER',
        flash: {
          unitLimit: 20,
          timeZone: ZONE,
          packDate: { kind: 'BEST_BEFORE', date: '2026-12-31' },
        },
      }),
    );
    expect(screen.getByText('Best before')).toBeTruthy();
    expect(screen.getByText('31 Dec 2026')).toBeTruthy();
    cleanup();
    page(
      detail({
        type: 'CUSTOMER_GROUP',
        seller: SELLER,
        funding: 'SELLER',
        segment: { kind: 'SELLER_NEW', minDaysSinceLastOrder: null, groupId: null },
      }),
    );
    expect(screen.getByText(/the customer’s first order from this store\./)).toBeTruthy();
  });

  it('names the first goods and says how many more there are', () => {
    const productIds = ['a', 'b', 'c'];
    const goods = (names: RuleWords['names']) =>
      ruleRows(detail({ productIds }), { ...words, names }).find((row) => row.key === 'products')
        ?.value;
    expect(goods({ goods: null, group: null })).toBe('goods.PRODUCT{"count":3}');
    expect(goods({ goods: ['Milk', 'Rice'], group: null })).toContain(
      'goods-named.more{\\"names\\":\\"Milk, Rice\\",\\"more\\":1}',
    );
  });

  it('names the gift of a gift with purchase once it is read', () => {
    const gift = (names: RuleWords['names']) =>
      ruleRows(detail({ type: 'GIFT_WITH_PURCHASE', giftProductId: 'p-1', getQty: 1 }), {
        ...words,
        names,
      }).find((row) => row.key === 'gift')?.value;
    expect(gift({ goods: null, group: null, gift: null })).toBeUndefined();
    expect(gift({ goods: null, group: null, gift: 'Medjool dates' })).toBe('Medjool dates');
  });

  it('lists only the limits that are set, and no sellers row for a seller promotion', () => {
    const keys = (patch: Partial<PromotionDetail>) =>
      ruleRows(detail(patch), words).map((entry) => entry.key);
    expect(keys({})).toEqual([
      'min-spend',
      'cap',
      'products',
      'sellers',
      'zones',
      'total-uses',
      'uses-per-customer',
      'combines',
      'who-pays',
    ]);
    expect(
      ruleRows(
        detail({
          hours: { weekdays: [2, 5], from: null, until: null, timeZone: 'Australia/Brisbane' },
        }),
        words,
      )[0],
    ).toEqual({ key: 'hours', value: '25 Australia/Brisbane' });
    expect(keys({ minSpendMinor: null, capMinor: null, seller: SELLER })).not.toEqual(
      expect.arrayContaining(['min-spend', 'cap', 'sellers']),
    );
  });
});

describe('a refused command', () => {
  it('is read by its code, never by its text', () => {
    expect(problemOf({ status: 409, code: 'promotions.too-many-active' })).toBe('too-many-active');
    expect(
      problemOf({
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'budgetMinor', code: 'below-spent' }] },
      }),
    ).toBe('below-spent');
    expect(problemOf({ status: 403, code: 'access.denied' })).toBe('denied');
    expect(problemOf({ status: 500, code: 'internal' })).toBe('generic');
  });
});
