// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import { adminNav } from '../nav.ts';
import type { PayoutFunding } from '../payouts/types.ts';
import type { AdminSession } from '../server/session.ts';
import { ADMIN_QUEUES, type WorkQueueAnswer } from '../work-queue/queues.ts';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  refresh: vi.fn(),
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
}));
vi.mock('../server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('next/navigation', () => ({
  redirect: mocks.redirect,
  useRouter: () => ({ refresh: mocks.refresh }),
}));

import { startAccountingOverview } from './overview-load.ts';
import { AccountingOverview } from './overview.tsx';
import {
  MONEY_QUEUES,
  OVERVIEW_PERMISSIONS,
  type OverviewSources,
  type OwedToSellers,
} from './types.ts';

// The accounting Overview (accounting PR 2.1).

const NOW = '2026-10-14T03:00:00.000Z';
const hours = (h: number) => new Date(Date.parse(NOW) + h * 3_600_000).toISOString();
const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
const owed = (over: Partial<OwedToSellers> = {}): OwedToSellers => ({
  countedAt: NOW,
  total: aud('1500000'),
  ready: aud('500000'),
  waiting: aud('400000'),
  inPayouts: aud('300000'),
  held: aud('200000'),
  blocked: aud('100000'),
  sellersOwe: aud('0'),
  notScheduled: aud('0'),
  nextRun: { at: hours(12), day: '2026-10-15', needed: aud('600000') },
  ...over,
});
type Check = NonNullable<PayoutFunding['check']>;
const check = (over: Partial<Check> = {}): Check => ({
  checkedAt: hours(-0.1),
  current: true,
  outcome: 'enough',
  available: aud('700000'),
  pending: aud('50000'),
  needed: aud('0'),
  waiting: aud('0'),
  waitingCount: 0,
  ...over,
});
const queue = (key: string, level: string, count: number, oldestAt: string, overdue = 0) => ({
  ...{ key, level, status: 'ok', count, overdue, oldestAt },
  limitMinutes: 60,
  countedAt: NOW,
});
const answer = (...queues: WorkQueueAnswer['queues']): WorkQueueAnswer => ({
  panel: 'admin',
  generatedAt: NOW,
  queues,
});
const ok = <T,>(value: T) => ({ kind: 'ok', value }) as const;
const ERROR = { kind: 'error' } as const;
const NONE: OverviewSources = {
  queues: null,
  owed: null,
  nextRun: null,
  credit: null,
  disputes: null,
};
const nextRun = (over: Partial<OwedToSellers> = {}, stored: Check | null = check()) =>
  ok({ owed: owed(over), funding: { check: stored } });

const show = (sources: Partial<OverviewSources>, permissionKeys = OVERVIEW_PERMISSIONS) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <AccountingOverview
        sources={{ ...NONE, ...sources }}
        permissionKeys={permissionKeys}
        zone="UTC"
      />
    </NextIntlClientProvider>,
  );
const headings = () => screen.queryAllByRole('heading', { level: 2 }).map((h) => h.textContent);
const card = (label: string) =>
  screen.getByText(label, { exact: true }).closest<HTMLElement>('[data-kpi-card]')!;

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('the accounting Overview', () => {
  it('shows its four parts in one order, each amount with what it covers', () => {
    show({
      queues: ok(answer()),
      owed: ok(owed()),
      nextRun: nextRun(),
      credit: ok({
        ...{ currency: 'AUD', owed: '124000', expiresSoon: '0' },
        ...{ waiting: '0', waitingCount: 0 },
      }),
      disputes: ok({ count: 2, amounts: [aud('41250'), { amountMinor: '900', currency: 'JPY' }] }),
    });
    expect(headings()).toEqual([
      'Needs you today',
      'Money owed to sellers: $15,000.00',
      'Next payout run: 14 Oct 2026, 3:00 pm UTC',
      'Customers',
    ]);
    const tiles = [...document.querySelectorAll('[data-kpi-card]')].map(
      (tile) => tile.querySelector('bdi')?.textContent,
    );
    expect(tiles.slice(0, 8)).toEqual([
      ...['$5,000.00', '$4,000.00', '$3,000.00', '$2,000.00', '$1,000.00'],
      ...['$6,000.00', '$7,000.00', '$500.00'],
    ]);
    expect(card('Store credit we owe').textContent).toContain('$1,240.00');
    expect(card('Open disputes').textContent).toContain('$412.50');
    expect(card('Open disputes').textContent).toContain('2 disputes');
    expect(card('Available in Stripe').textContent).toContain('Stripe balance read at 14 Oct');
  });

  it('links a figure only to a list that shows exactly that money', () => {
    show({
      owed: ok(owed()),
      credit: ok({
        ...{ currency: 'AUD', owed: '1', expiresSoon: '0', waiting: '0', waitingCount: 0 },
      }),
      disputes: ok({ count: 0, amounts: [aud('0')] }),
    });
    expect(screen.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual(
      [
        ['Open payouts', '/payouts'],
        ['Held', '/held-money?view=held'],
        ['Blocked', '/held-money?view=blocked'],
        ['Open disputes list', '/disputes'],
        ['Store credit we owe', '/store-credit'],
      ],
    );
    expect(card('Open disputes').textContent).toContain('$0.00');
    cleanup();
    show({ owed: ok(owed()) }, ['commission-payouts.settlement.view']);
    expect(screen.queryByRole('link', { name: 'Open payouts' })).toBeNull();
  });

  it('says what sellers owe us and what no run pays, only when there is any', () => {
    show({ owed: ok(owed()) });
    expect(screen.queryByText(/sellers owe us|no payout run/u)).toBeNull();
    cleanup();
    show({ owed: ok(owed({ sellersOwe: aud('700'), notScheduled: aud('900') })) });
    expect(screen.getByText(/Some sellers owe us \$7\.00/u)).toBeTruthy();
    expect(screen.getByText(/We also owe sellers \$9\.00/u)).toBeTruthy();
  });

  describe('the next payout run', () => {
    const SHORT = /Not enough money in Stripe/u;
    const UNKNOWN = /We can't tell if there is enough money/u;

    it('warns in red when Stripe has too little within a day of the run', () => {
      show({ nextRun: nextRun({}, check({ available: aud('450000') })) });
      const banner = screen.getByRole('alert').textContent;
      expect(banner).toMatch(SHORT);
      expect(banner).toContain(
        '$6,000.00 is needed and $4,500.00 is available. $1,500.00 is missing.',
      );
    });

    it('says it quietly while the run is further away, and nothing when it is covered', () => {
      const later = { nextRun: { at: hours(25), day: '2026-10-15', needed: aud('600000') } };
      show({ nextRun: nextRun(later, check({ available: aud('450000') })) });
      expect(screen.queryByRole('alert')).toBeNull();
      expect(
        screen.getByText(
          'Stripe has $1,500.00 less than the next run needs. $500.00 is on the way.',
        ),
      ).toBeTruthy();
      cleanup();
      show({ nextRun: nextRun({}, check({ available: aud('600000') })) });
      expect(screen.queryByText(/less than the next run needs/u)).toBeNull();
      expect(screen.queryByText(SHORT)).toBeNull();
    });

    it('shows a balance below zero as such', () => {
      show({ nextRun: nextRun({}, check({ available: aud('-100') })) });
      expect(card('Available in Stripe').textContent).toContain('-$1.00');
      expect(screen.getByRole('alert').textContent).toContain('$6,001.00 is missing');
    });

    it.each([
      ['never checked', null, 'Not checked yet', 'Stripe balance'],
      [
        'not readable',
        check({ available: null, pending: null, outcome: 'unreadable' }),
        'Not available',
        'Last tried 14 Oct 2026',
      ],
      [
        'too old',
        check({ current: false, available: aud('1') }),
        'Not available',
        'Last read 14 Oct 2026',
      ],
    ])('never compares or shows a balance that is %s', (_, stored, note, scope) => {
      show({ nextRun: nextRun({}, stored) });
      for (const label of ['Available in Stripe', 'On the way in Stripe']) {
        expect(card(label).textContent).toContain(note);
        expect(card(label).textContent).toContain(scope);
        expect(card(label).querySelector('bdi')).toBeNull();
      }
      expect(screen.queryByText(SHORT)).toBeNull();
      expect(screen.getByText(UNKNOWN)).toBeTruthy();
    });

    it('is not planned while no seller has a payout ahead', () => {
      show({ nextRun: nextRun({ nextRun: null }, null) });
      expect(headings()).toEqual(['Next payout run: not planned yet']);
      expect(screen.queryByText('Needed')).toBeNull();
      expect(screen.queryByText(UNKNOWN)).toBeNull();
    });
  });

  describe('Needs you today', () => {
    const rows = () => within(screen.getByRole('list')).getAllByRole('listitem');

    it('lists the money queues with work, the most urgent first, each with its link', () => {
      show({
        queues: ok(
          answer(
            queue('catalog.pending-offers', 'today', 9, hours(-3)),
            queue('commission-payouts.payouts-to-approve', 'today', 2, hours(-26), 1),
            queue('wallet.credit-requests', 'today', 0, hours(0)),
            queue('payments.failed-webhooks', 'today', 1, hours(-0.5)),
            queue('commission-payouts.disputes-due', 'critical', 1, hours(20)),
          ),
        ),
      });
      expect(
        rows().map((row) => [row.textContent, within(row).getByRole('link').getAttribute('href')]),
      ).toEqual([
        [
          '1 dispute needs a reply within 24 hoursDue in 20hOpen disputes',
          '/disputes?view=needs-response&due=next-24-hours',
        ],
        ['2 payouts wait for approval1 overdueOpen payouts', '/payouts?status=awaiting-approval'],
        [
          '1 Stripe event was not appliedOldest 30mOpen events',
          '/work-queue?view=all&queue=payments.failed-webhooks',
        ],
      ]);
    });

    it('is calm only when every queue was read and is empty', () => {
      const CALM = 'Nothing needs you right now.';
      const empty = queue('wallet.credit-requests', 'today', 0, hours(0));
      show({ queues: ok(answer(empty)) });
      expect(screen.getByText(CALM)).toBeTruthy();
      cleanup();
      show({
        queues: ok(
          answer(empty, {
            key: 'commission-payouts.payout-holds',
            level: 'today',
            status: 'error',
          }),
        ),
      });
      expect(screen.queryByText(CALM)).toBeNull();
      expect(rows().map((row) => row.textContent)).toEqual(["Active payout holdsCouldn't load"]);
      expect(screen.queryByRole('link')).toBeNull();
    });

    it('has a sentence and a link text for every money queue', () => {
      show({
        queues: ok(answer(...MONEY_QUEUES.map((key) => queue(key, 'today', 3, hours(-1))))),
      });
      expect(rows()).toHaveLength(MONEY_QUEUES.length);
      for (const row of rows()) {
        expect(row.textContent).toMatch(/^3 /u);
        expect(row.textContent).not.toContain('accounting.');
        expect(within(row).getByRole('link').textContent).toMatch(/^Open /u);
      }
    });
  });

  it('says once what could not be loaded, never a zero, and reads again when asked', () => {
    show({ queues: ERROR, owed: ERROR, nextRun: ERROR, credit: ERROR, disputes: ERROR });
    expect(
      screen.getAllByRole('alert').map((alert) => alert.querySelector('p')?.textContent),
    ).toEqual([
      'The list of what needs you could not be loaded.',
      'Money owed to sellers could not be loaded.',
      'The next payout run could not be loaded.',
      'Store credit could not be loaded.',
      'Open disputes could not be loaded.',
    ]);
    expect(document.body.textContent).not.toContain('$');
    expect(headings()[1]).toBe('Money owed to sellers');
    fireEvent.click(screen.getAllByRole('button', { name: 'Try again' })[1]!);
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('shows skeletons under its headings while the reads run, and says so once', async () => {
    const never = new Promise<never>(() => undefined);
    // eslint-disable-next-line @typescript-eslint/require-await -- React wants an async act here
    await act(async () => {
      show({ queues: never, owed: never, nextRun: never, credit: never, disputes: never });
    });
    expect(screen.getByRole('status').textContent).toBe('Loading the overview');
    expect(headings()).toEqual([
      ...['Needs you today', 'Money owed to sellers', 'Next payout run', 'Customers'],
    ]);
    expect(document.querySelectorAll('[data-skeleton="stat"]')).toHaveLength(10);
  });
});

describe('the reads of the accounting Overview', () => {
  const session = (...permissionKeys: string[]) => ({ permissionKeys }) as unknown as AdminSession;
  const settle = async (sources: OverviewSources) =>
    Object.fromEntries(
      await Promise.all(
        Object.entries(sources).map(async ([id, read]) => [id, (await read) as unknown] as const),
      ),
    ) as Record<keyof OverviewSources, unknown>;
  const asked = () => (mocks.get.mock.calls as [string][]).map(([path]) => path).sort();

  beforeEach(() => {
    mocks.get.mockImplementation((path: string) =>
      Promise.resolve({
        kind: 'ok',
        body:
          path === 'dashboard/admin/work-queue'
            ? answer(queue('commission-payouts.payout-holds', 'today', 1, NOW))
            : { path },
      }),
    );
  });

  it.each([
    [['commission-payouts.settlement.view'], ['owed', 'queues']],
    [['commission-payouts.payout.view'], ['queues']],
    [['commission-payouts.dispute.view'], ['disputes', 'queues']],
    [['commission-payouts.money-check.view'], ['queues']],
    [['wallet.credit.view'], ['credit', 'queues']],
    [
      ['commission-payouts.settlement.view', 'commission-payouts.payout.view'],
      ['nextRun', 'owed', 'queues'],
    ],
    [['catalog.product.view'], []],
  ])('with %j reads only %j', async (keys, shown) => {
    const sources = startAccountingOverview(session(...keys));
    const present = Object.entries(sources).filter(([, read]) => read !== null);
    expect(present.map(([id]) => id).sort()).toEqual(shown);
    await settle(sources);
  });

  it('asks once for the money owed, which two parts show', async () => {
    const all = await settle(startAccountingOverview(session(...OVERVIEW_PERMISSIONS)));
    expect(asked()).toEqual([
      'commission-payouts/admin/open-disputes',
      'commission-payouts/admin/owed-to-sellers',
      'commission-payouts/admin/payout-funding',
      'dashboard/admin/work-queue',
      'wallet/admin/credit-summary',
    ]);
    expect(all.nextRun).toMatchObject({
      kind: 'ok',
      value: { funding: { path: 'commission-payouts/admin/payout-funding' } },
    });
  });

  it('keeps a failure to its own part, and leaves out what the API refuses', async () => {
    mocks.get.mockImplementation((path: string) =>
      Promise.resolve(
        path.endsWith('payout-funding')
          ? { kind: 'unavailable' }
          : path.endsWith('open-disputes')
            ? { kind: 'forbidden' }
            : { kind: 'ok', body: answer() },
      ),
    );
    const all = await settle(startAccountingOverview(session(...OVERVIEW_PERMISSIONS)));
    expect(all).toMatchObject({ owed: { kind: 'ok' }, nextRun: ERROR, disputes: null });
    // No money queue in the answer: the admin may see none.
    expect(all.queues).toBeNull();
  });

  it('knows every money queue it asks for', () => {
    const known = ADMIN_QUEUES.map(({ key }) => key);
    expect(MONEY_QUEUES.filter((key) => !known.includes(key))).toEqual([]);
  });
});

it('opens from the menu with the same keys as the page', () => {
  const item = adminNav.items.find(({ id }) => id === 'accounting-overview');
  expect(item).toMatchObject({ href: '/accounting', anyOf: OVERVIEW_PERMISSIONS });
  const first = adminNav.items.find(({ group }) => group === 'accounting');
  expect(first?.id).toBe('accounting-overview');
});
