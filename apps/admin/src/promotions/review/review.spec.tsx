// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/review',
  useSearchParams: () => new URLSearchParams('type=promotion'),
}));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { ReviewQueueView } from '../../catalog/review-queue-view.tsx';
import { PromotionPage } from '../promotion-page.tsx';
import { PromotionsView } from '../promotions-view.tsx';
import type { PromotionDetail, PromotionRow } from '../types.ts';
import type { ReviewDetail, ReviewRow } from './types.ts';

// The review queue of seller promotions (marketing plan PR 0.5): its tab on the review queue, the
// list, the panel with Approve and Reject…, and the ways in from the Promotions list and page.

const call = vi.mocked(callApi);
const id = (n: string) => `0190a000-0000-7000-8000-0000000000${n}`;
const KURABY = { id: id('51'), storeName: 'Kuraby Fresh Halal' };
const VERSION = '2026-11-12T01:00:00.000Z';

const promotion = (n: string, name: string): ReviewRow['promotion'] => ({
  id: id(n),
  type: 'SELLER_SALE',
  name,
  code: null,
  pausedBy: null,
  testMode: false,
  specialCampaign: false,
  funding: 'SELLER',
  platformSplitBps: null,
  combinable: true,
  startsAt: '2026-11-14T00:00:00Z',
  endsAt: null,
  createdAt: '2026-11-12T01:00:00Z',
  currency: 'AUD',
  reward: { kind: 'PERCENT', bps: 2000, amountMinor: null },
  minSpendMinor: null,
  capMinor: null,
  maxPerOrderMinor: null,
  budgetMinor: null,
  budgetUse: null,
  maxTotalUses: null,
  maxUsesPerCustomer: null,
  hours: null,
  productIds: [id('71'), id('72')],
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
  usage: { usesCount: 0, spentMinor: '0', sellerShareMinor: '0', platformShareMinor: '0' },
  updatedAt: VERSION,
});
const entry = (
  n: string,
  name: string,
  patch: { review?: Partial<ReviewRow['review']>; displayStatus?: ReviewRow['displayStatus'] } = {},
): ReviewRow => ({
  review: {
    id: id(n),
    reason: 'NEW_SELLER',
    status: 'OPEN',
    openedAt: '2026-11-12T01:00:00Z',
    decidedAt: null,
    rejection: null,
    ...patch.review,
  },
  promotion: promotion(`a${n[1]}`, name),
  displayStatus: patch.displayStatus ?? 'PENDING_APPROVAL',
  seller: KURABY,
});
const HONEY = entry('b1', 'Honey 20% off');
const BREAD = entry('b2', 'Bread deal', {
  review: { reason: 'POST_REVIEW' },
  displayStatus: 'ACTIVE',
});
const OLD = entry('b3', 'Old sale', {
  review: {
    status: 'REJECTED',
    decidedAt: '2026-11-13T01:00:00Z',
    rejection: { reason: 'MISLEADING', note: 'The old price was never charged.' },
  },
  displayStatus: 'REJECTED',
});
const detailOf = (row: ReviewRow, patch: Partial<ReviewDetail> = {}): ReviewDetail => ({
  ...row,
  products: [
    { id: id('71'), name: 'Organic honey 500 g' },
    { id: id('72'), name: null },
  ],
  history: {
    approved: 4,
    rejected: 1,
    latest: [
      {
        promotionId: id('a9'),
        name: 'Eid sale',
        status: 'REJECTED',
        openedAt: '2026-10-01T01:00:00Z',
        rejectionReason: 'DISCOUNT_TOO_HIGH',
      },
    ],
  },
  sellerActiveSince: '2026-09-01T00:00:00Z',
  ...patch,
});

type Answer = Awaited<ReturnType<typeof callApi>>;
const ok = (body: unknown): Answer => ({ ok: true, status: 200, body });
const no = (status: number, code: string): Answer => ({ ok: false, failure: { status, code } });

let command: (method: string, path: string, body: unknown) => Answer;
let details: ReadonlyMap<string, ReviewDetail>;
let rows: readonly ReviewRow[];
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  window.localStorage.clear();
  router.push.mockReset();
  rows = [HONEY, BREAD, OLD];
  details = new Map(rows.map((row) => [row.review.id, detailOf(row)]));
  command = () => ok({});
  call.mockReset();
  call.mockImplementation((method, path, body) => {
    const target = String(path);
    if (method !== 'GET') return Promise.resolve(command(method, target, body));
    if (target.startsWith('lists/')) return Promise.resolve(ok({ items: [] }));
    if (target === 'promotions/admin/reviews/count') return Promise.resolve(ok({ open: 1 }));
    if (target.startsWith('promotions/admin/reviews/list/counts')) {
      return Promise.resolve(ok({ counts: { open: 2, approved: 9, rejected: 1, all: 12 } }));
    }
    if (target.startsWith('promotions/admin/reviews/list')) {
      return Promise.resolve(
        ok({
          items: rows,
          sellers: [KURABY],
          total: rows.length,
          page: 1,
          pageSize: 25,
          paging: 'pages',
          hasNext: false,
        }),
      );
    }
    const found = details.get(target.split('/').at(-1) ?? '');
    return Promise.resolve(found === undefined ? no(404, 'not-found') : ok(found));
  });
});
afterEach(cleanup);

const wrap = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <div id="mp-page-actions" />
      {node}
    </NextIntlClientProvider>,
  );
const queue = (products = true) =>
  wrap(
    <ReviewQueueView
      tab="promotion"
      paging="pages"
      accountId="acc-1"
      marketId="AU"
      csrfToken="csrf-1"
      zone="Australia/Brisbane"
      products={products}
      promotions={{ open: 2 }}
      canOpenSellers
      ruleNames={{ products: true, brands: true, collections: true, customers: true }}
    />,
  );
const commands = () =>
  call.mock.calls.filter(([method]) => method !== 'GET').map(([m, path, body]) => [m, path, body]);
const reads = (part: string) =>
  call.mock.calls.filter(([method, path]) => method === 'GET' && String(path).includes(part));
const openPanel = async (name: string) => {
  fireEvent.click(await screen.findByRole('button', { name: `Review ${name}` }));
  const panel = await screen.findByRole('dialog', { name: 'Review promotion' });
  await within(panel).findByText('Rule');
  return within(panel);
};
const reject = async (panel: Pick<typeof screen, 'getByRole'>) => {
  fireEvent.click(panel.getByRole('button', { name: 'Reject…' }));
  return within(await screen.findByRole('dialog', { name: 'Reject “Honey 20% off”?' }));
};

describe('the Promotions tab of the review queue', () => {
  it('lists what waits first, with its discount in words and why it is there', async () => {
    queue();
    expect(await screen.findByText('Honey 20% off')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Promotions.*2/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Waiting.*2/ })).toBeTruthy();
    expect(screen.getAllByText('Not live until approved').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Live now').length).toBeGreaterThan(0);
    expect(screen.getAllByText('After-the-fact check').length).toBeGreaterThan(0);
    // The first tab is the API's own default: no `view` in the address.
    expect(String(reads('reviews/list?')[0]?.[1])).not.toContain('view=');
    // One read of the page: columns that change on each render would read it again and again.
    expect(reads('reviews/list?')).toHaveLength(1);
  });

  it('is the only tab for an admin without the catalogue', async () => {
    queue(false);
    await screen.findByText('Honey 20% off');
    expect(screen.queryByRole('link', { name: /Offers/ })).toBeNull();
  });

  it('shows what an admin needs to decide, and approves the version shown', async () => {
    queue();
    const panel = await openPanel('Honey 20% off');
    expect(panel.getByText(/This seller is new here/)).toBeTruthy();
    expect(panel.getByRole('link', { name: 'Organic honey 500 g' })).toBeTruthy();
    expect(panel.getByRole('link', { name: 'Product 0190a000 (no published name)' })).toBeTruthy();
    expect(panel.getByText('Eid sale')).toBeTruthy();
    expect(panel.getByText(/Discount too high/)).toBeTruthy();
    expect(panel.queryByRole('button', { name: 'Pause…' })).toBeNull();
    fireEvent.click(panel.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(commands()).toEqual([
      [
        'PUT',
        `promotions/admin/reviews/${id('b1')}`,
        { decision: 'APPROVE', promotionVersion: VERSION },
      ],
    ]);
    await waitFor(() => expect(reads('reviews/list?')).toHaveLength(2));
    expect(await screen.findByRole('link', { name: /Promotions.*1/ })).toBeTruthy();
  });

  it('names a whole category as what the discount is for, never every product', async () => {
    const row = {
      ...HONEY,
      promotion: { ...HONEY.promotion, productIds: [], categoryIds: [id('c1')] },
    };
    rows = [row];
    details = new Map([[row.review.id, detailOf(row, { products: [] })]]);
    queue();
    const words = /1 chosen category, with the categories under it/;
    expect((await screen.findAllByText(words)).length).toBeGreaterThan(0);
    const panel = await openPanel('Honey 20% off');
    expect(panel.getAllByText(words)).toHaveLength(2);
    expect(panel.queryByText(/every product of this store/)).toBeNull();
  });

  it('asks for a reason, and with Other for a note, before it rejects', async () => {
    queue();
    const dialog = await reject(await openPanel('Honey 20% off'));
    const send = () => fireEvent.click(dialog.getByRole('button', { name: 'Reject promotion' }));
    send();
    expect(dialog.getByRole('alert').textContent).toBe('Choose a reason.');
    fireEvent.click(dialog.getByRole('radio', { name: 'Other' }));
    send();
    expect(dialog.getByText(/Write a note/)).toBeTruthy();
    const note = dialog.getByRole('textbox', { name: /Note to the seller/ });
    fireEvent.change(note, { target: { value: 'x'.repeat(501) } });
    send();
    expect(dialog.getByText('Use at most 500 characters.')).toBeTruthy();
    expect(commands()).toEqual([]);
    fireEvent.change(note, { target: { value: ' Please use a clear name. ' } });
    send();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(commands()[0]?.[2]).toEqual({
      decision: 'REJECT',
      rejectionReason: 'OTHER',
      rejectionNote: 'Please use a clear name.',
      promotionVersion: VERSION,
    });
  });

  it('decides nothing when the seller changed it meanwhile, and reads the new version', async () => {
    command = () => no(409, 'promotions.invalid-state');
    queue();
    const panel = await openPanel('Honey 20% off');
    const dialog = await reject(panel);
    fireEvent.click(dialog.getByRole('radio', { name: 'Wrong products' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Reject promotion' }));
    expect(await panel.findByText(/The seller changed this promotion/)).toBeTruthy();
    expect(panel.getByRole<HTMLButtonElement>('button', { name: 'Approve' }).disabled).toBe(true);
    const fresh = {
      ...HONEY,
      promotion: { ...HONEY.promotion, updatedAt: '2026-11-13T00:00:00Z' },
    };
    details = new Map([[id('b1'), detailOf(fresh)]]);
    command = () => ok({});
    fireEvent.click(panel.getByRole('button', { name: 'Reload' }));
    fireEvent.click(await panel.findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(commands()).toHaveLength(2));
    expect(commands()[1]?.[2]).toEqual({
      decision: 'APPROVE',
      promotionVersion: '2026-11-13T00:00:00Z',
    });
  });

  it('pauses a live one from the panel and keeps its review open', async () => {
    queue();
    const panel = await openPanel('Bread deal');
    fireEvent.click(panel.getByRole('button', { name: 'Pause…' }));
    const dialog = within(await screen.findByRole('dialog', { name: /Pause “Bread deal”/ }));
    fireEvent.click(dialog.getByRole('button', { name: /^Pause/ }));
    await waitFor(() =>
      expect(commands().map(([, path]) => path)).toEqual([
        `promotions/admin/promotions/${id('a2')}/pause`,
      ]),
    );
    expect(await panel.findByRole('button', { name: 'Approve' })).toBeTruthy();
  });

  it('shows a decided entry with its reason and note, and no buttons', async () => {
    queue();
    const panel = await openPanel('Old sale');
    expect(panel.getByText(/The old price was never charged/)).toBeTruthy();
    expect(panel.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(panel.queryByRole('button', { name: 'Reject…' })).toBeNull();
  });

  it('says so when the entry is gone', async () => {
    details = new Map();
    queue();
    fireEvent.click(await screen.findByRole('button', { name: 'Review Honey 20% off' }));
    expect(await screen.findByText(/not in the review queue any more/)).toBeTruthy();
  });

  it('approves the ticked ones that wait, and names one the seller changed', async () => {
    command = (_method, path) =>
      path.endsWith(id('b2')) ? no(409, 'promotions.invalid-state') : ok({});
    queue();
    await screen.findByText('Honey 20% off');
    for (const box of screen.getAllByRole('checkbox', { name: /^Select (Honey|Bread|Old)/ })) {
      fireEvent.click(box);
    }
    fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Approve…' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Approve 2 promotions?' }));
    expect(dialog.getByText(/1 ticked promotion was decided already/)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Approve now' }));
    expect(
      await dialog.findByText(/1 promotion was approved\. 1 could not be approved/),
    ).toBeTruthy();
    expect(dialog.getByRole('listitem').textContent).toBe('Bread deal');
    expect(commands()).toHaveLength(2);
  });
});

describe('the ways in from Marketing › Promotions', () => {
  it('opens the panel from the row menu, only where a review is open', async () => {
    const row = (n: string, name: string, openReviewId: string | null): PromotionRow => ({
      id: id(n),
      name,
      code: null,
      type: 'SELLER_SALE',
      status: 'PENDING_APPROVAL',
      pausedBy: null,
      testMode: false,
      seller: KURABY,
      openReviewId,
      startsAt: '2026-11-14T00:00:00Z',
      endsAt: null,
      usesCount: 0,
      createdAt: '2026-11-12T01:00:00Z',
      money: null,
    });
    const answer = call.getMockImplementation();
    call.mockImplementation((method, path, ...rest) =>
      String(path).startsWith('promotions/admin/list?')
        ? Promise.resolve(
            ok({
              items: [row('a1', 'Honey 20% off', id('b1')), row('a5', 'Checked sale', null)],
              total: 2,
              page: 1,
              pageSize: 25,
              paging: 'pages',
              hasNext: false,
            }),
          )
        : String(path).startsWith('promotions/admin/list/counts')
          ? Promise.resolve(ok({ counts: {}, budgetWarnings: 0, testMode: false }))
          : (answer?.(method, path, ...rest) ?? Promise.resolve(ok({}))),
    );
    wrap(
      <PromotionsView
        manager
        canOpenSellers
        ruleNames={{ products: true, brands: true, collections: true, customers: true }}
        csrfToken="csrf-1"
        paging="pages"
        accountId="acc-1"
        marketId="AU"
        zone="Australia/Brisbane"
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Checked sale' }));
    expect(screen.queryByRole('menuitem', { name: 'Review…' })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Honey 20% off' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Review…' }));
    const panel = within(await screen.findByRole('dialog', { name: 'Review promotion' }));
    expect(await panel.findByRole('button', { name: 'Approve' })).toBeTruthy();
  });

  const page = (patch: Partial<PromotionDetail>) => {
    wrap(
      <PromotionPage
        initial={{
          ...HONEY.promotion,
          displayStatus: 'PENDING_APPROVAL',
          seller: KURABY,
          openReviewId: null,
          openApproval: null,
          rejection: null,
          ...patch,
        }}
        initialTab={undefined}
        gates={{
          sellers: true,
          customers: true,
          orders: true,
          approve: false,
          products: true,
          brands: true,
          collections: true,
        }}
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
      />,
    );
  };

  it('opens it from the page of a promotion that waits', async () => {
    page({ openReviewId: id('b1') });
    fireEvent.click(screen.getByRole('button', { name: 'Review…' }));
    const panel = within(await screen.findByRole('dialog', { name: 'Review promotion' }));
    expect(await panel.findByRole('button', { name: 'Approve' })).toBeTruthy();
  });

  it('says on the page of a rejected one why, and what the seller was told', () => {
    page({
      displayStatus: 'REJECTED',
      rejection: { reason: 'MISLEADING', note: 'The old price was never charged.' },
    });
    expect(screen.getByText('Rejected: Misleading discount or price')).toBeTruthy();
    expect(screen.getByText('Note to the seller: The old price was never charged.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Review…' })).toBeNull();
  });
});
