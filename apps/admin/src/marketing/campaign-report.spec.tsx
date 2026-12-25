// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { CampaignReportCard } from './campaign-report.tsx';
import { canReadResults, type CampaignReport } from './report-types.ts';
import { REPORT, RESULTS, withoutFigures } from './report.fixture.ts';
import type { CampaignDetail } from './types.ts';
import { useCampaignReport } from './use-campaign-report.ts';

const call = vi.mocked(callApi);
const ID = '0190a000-0000-7000-8000-0000000000a1';
type Shown = Pick<CampaignDetail, 'id' | 'state' | 'offers' | 'goal'>;
const campaign: Shown = {
  id: ID,
  state: 'RUNNING',
  goal: 'NEW_BUYERS',
  offers: { state: 'read', count: 0, notReady: 0, items: [] },
};
const ok = (body: CampaignReport) => ({ ok: true as const, status: 200, body });
const no = (status: number) => ({
  ok: false as const,
  failure: { status, code: 'access.unavailable' },
});

function Section({ one, allowed }: { readonly one: Shown; readonly allowed: boolean }) {
  const read = useCampaignReport(one, allowed);
  return <CampaignReportCard read={read} goal={one.goal} at={(instant) => instant} />;
}
const page = (patch: Partial<Shown> = {}, allowed = true) => (
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
    <Section one={{ ...campaign, ...patch }} allowed={allowed} />
  </NextIntlClientProvider>
);
const show = async (body: CampaignReport, patch: Partial<Shown> = {}) => {
  call.mockResolvedValue(ok(body));
  const view = render(page(patch));
  await waitFor(() => expect(screen.queryByText('Loading the results')).toBeNull());
  return view;
};
const tile = (label: string) => screen.getByText(label).parentElement!.textContent;
const text = () => document.body.textContent;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('the results of a campaign', () => {
  it('shows what it brought and cost, with the figure of its goal marked', async () => {
    await show(REPORT);
    expect(call).toHaveBeenCalledWith('GET', `reporting/admin/campaigns/${ID}`);
    expect(tile('Orders')).toBe('Orders86');
    expect(tile('Sales')).toContain('$6,880.00');
    expect(tile('Average order')).toBe('Average order$80.00');
    expect(tile('New buyers')).toBe(
      'New buyers31The goal of this campaign · Not known for 5 orders',
    );
    expect(tile('Repeat orders')).toContain('50');
    const order = (label: string) => text()!.indexOf(label);
    expect(order('New buyers')).toBeLessThan(order('Average order'));
    expect(tile('Discount cost')).toBe('Discount cost$835.50Mondapac $615.00 · Sellers $220.50');
    // A loss has the panel's minus sign.
    expect(tile('Net revenue')).toContain('−$103.20');
    expect(tile('Net revenue')).toContain('−$1.26 an order, before GST. From 82 of 90 paid orders');
    expect(text()).toContain('Partner codesHeld back');
    expect(text()).toContain('Not counted: 3 cancelled, 1 fully refunded, 4 not paid yet.');
    expect(screen.queryByText(/Link counting is off/)).toBeNull();
  });

  it('marks another figure for another goal, and says which goals it does not measure', async () => {
    const view = await show(REPORT, { goal: 'BIGGER_BASKET' });
    expect(tile('Average order')).toContain('The goal of this campaign');
    expect(tile('New buyers')).not.toContain('The goal of this campaign');
    view.rerender(page({ goal: 'NEW_SELLERS' }));
    expect(screen.queryByText('The goal of this campaign')).toBeNull();
    expect(text()).toContain('These results do not measure it');
    view.rerender(page({ goal: 'CATEGORY_SALES' }));
    expect(text()).toContain('of all goods in these orders, not of one category');
  });

  it('says that the Market counts no links, and shows no row of zero for them', async () => {
    await show({
      ...REPORT,
      countsLinks: false,
      results: { ...RESULTS, bySource: { links: 0, partners: 8, discountOnly: 78 } },
    });
    expect(screen.getByText(/Only orders with a partner code or a discount/)).toBeTruthy();
    expect(screen.queryByText('Campaign links')).toBeNull();
    expect(text()).toContain('Partner codes8');
    expect(text()).not.toContain('Held back');
    cleanup();
    // Counted before it was switched off: those orders stay.
    await show({ ...REPORT, countsLinks: false });
    expect(screen.getByText(/Orders that links brought earlier are still included/)).toBeTruthy();
    expect(screen.getByText('Campaign links')).toBeTruthy();
  });

  it('says in words what it holds back or cannot tell, never zero', async () => {
    const figures = { ...RESULTS.figures!, buyers: null, salesIncomplete: true };
    const margin = { ...REPORT.margin!, net: null, perOrder: null };
    const view = await show({
      ...REPORT,
      results: { ...RESULTS, figures },
      margin: { ...margin, status: 'withheld', reason: 'too-few-orders' },
    });
    expect(tile('New buyers')).toBe(
      'New buyersNot enough data yetThe goal of this campaign · Shown when new buyers and repeat orders are each 0, or at least 5',
    );
    expect(tile('Repeat orders')).toBe(
      'Repeat ordersNot enough data yetShown when new buyers and repeat orders are each 0, or at least 5',
    );
    expect(tile('Sales')).toContain('Some older orders are missing');
    expect(tile('Average order')).toContain('Some older sales are missing');
    expect(tile('Net revenue')).toBe(
      'Net revenueNot yetToo many of the orders still wait for a cost',
    );
    view.unmount();
    const failed = await show({ ...REPORT, margin: { ...margin, status: 'unavailable' } });
    expect(tile('Net revenue')).toBe('Net revenueCouldn’t load');
    failed.unmount();
    // Without its key the tile is absent.
    await show({ ...REPORT, margin: null });
    expect(screen.queryByText('Net revenue')).toBeNull();
  });

  it.each([
    [withoutFigures('not-started'), 'Not started yet'],
    [withoutFigures('preparing'), 'Still being counted'],
    [withoutFigures('too-many-orders'), 'Too many orders to add up here'],
    [
      withoutFigures('not-enough-data', {
        leftOut: { cancelled: 0, refunded: 0, waiting: 0 },
        bySource: { links: null, partners: 0, discountOnly: 0 },
      }),
      'Figures show from 5 orders',
    ],
    [
      withoutFigures('not-enough-data', {
        orders: 0,
        leftOut: { cancelled: 0, refunded: 0, waiting: 2 },
        bySource: { links: 0, partners: 0, discountOnly: 0 },
      }),
      'No orders yet',
    ],
  ])('says why there are no figures', async (body, words) => {
    await show(body);
    expect(text()).toContain(words);
    expect(screen.queryByText('Average order')).toBeNull();
    if (body.results.orders === 0) {
      expect(text()).toContain('Not counted: 2 not paid yet.');
      cleanup();
      await show({ ...body, state: 'ENDED' });
      expect(text()).toContain('No paid orders came from this campaign.');
      expect(screen.queryByText('Where the orders came from')).toBeNull();
    }
  });

  it('is absent, and not read, before the start and without the keys', () => {
    const view = render(page({ state: 'SCHEDULED' }));
    view.rerender(page({ state: 'DRAFT' }));
    view.rerender(page({}, false));
    expect(text()).toBe('');
    expect(call).not.toHaveBeenCalled();
    const keys = [
      'marketing.campaign.view',
      'commission-payouts.settlement.view',
      'promotions.promotion.manage',
    ];
    expect(canReadResults(keys)).toBe(true);
    for (const key of keys) expect(canReadResults(keys.filter((one) => one !== key))).toBe(false);
  });

  it('offers to read again when it failed, and keeps what is there when a later read fails', async () => {
    call.mockResolvedValueOnce(no(503));
    const view = render(page());
    const again = await screen.findByRole('button', { name: 'Try again' });
    call.mockResolvedValueOnce(ok(REPORT));
    fireEvent.click(again);
    await screen.findByText('Average order');
    call.mockResolvedValueOnce(no(503));
    view.rerender(page({ offers: { ...campaign.offers, count: 1 } }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(3));
    expect(tile('Orders')).toBe('Orders86');
  });
});
