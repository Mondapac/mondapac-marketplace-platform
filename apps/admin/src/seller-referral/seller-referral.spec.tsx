// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/seller-referral',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { SellerReferralView } from './seller-referral-view.tsx';
import {
  CLOSED_FOR,
  COST_FINDINGS,
  COST_PARTS,
  HELD_FOR,
  REWARD_STATES,
  SELLER_REFERRAL_STATUSES,
  type SellerCostCheck,
  type SellerProgram,
  type SellerReferralRow,
  type SellerReferralTab,
  type SellerTerms,
} from './types.ts';

const call = vi.mocked(callApi);
const id = (n: string) => `0190a000-0000-7000-8000-0000000000${n}`;
const TERMS: SellerTerms = {
  version: 3,
  currency: 'AUD',
  publishedAt: '2026-12-20T00:00:00Z',
  open: true,
  goalMinor: '100000',
  goalDays: 90,
  yearlyLimit: 10,
  referrer: { rate: { rateBps: 1000, months: 3, capMinor: '7500' }, amount: null },
  shop: { rate: { rateBps: 1000, months: 3, capMinor: '5000' }, amount: null },
  shopRateStart: 'GOAL',
};
const PROGRAM: SellerProgram = {
  currency: 'AUD',
  enabled: true,
  rewardsAllowed: true,
  maxRateBps: 1500,
  versions: [TERMS, { ...TERMS, version: 2, open: false }],
};
const COST: SellerCostCheck = {
  currency: 'AUD',
  lines: [
    { part: 'REFERRER_RATE', mostMinor: '7500' },
    { part: 'SHOP_RATE', mostMinor: '5000' },
  ],
  totalMinor: '12500',
  leftMinor: '11596',
  findings: ['MORE_THAN_LEFT'],
};
const row = (n: string, patch: Partial<SellerReferralRow> = {}): SellerReferralRow => ({
  id: id(n),
  sellerId: id('51'),
  referringSellerId: id('52'),
  shopName: 'Green Valley Butcher',
  referringShopName: 'Sunnybank Spices',
  status: 'HELD',
  joinedAt: '2026-10-01T00:00:00Z',
  approvedAt: '2026-10-05T00:00:00Z',
  goalEndsAt: '2027-01-03T00:00:00Z',
  countedMinor: '120000',
  countedAt: new Date().toISOString(),
  goalReachedAt: '2026-12-20T00:00:00Z',
  holdReasons: ['OWNER_MAYBE_SAME'],
  rejectReason: null,
  referrerRewarded: false,
  rewardState: 'NONE',
  earlyRateAt: null,
  decidedAt: null,
  decidedByAccountId: null,
  version: 7,
  terms: TERMS,
  ...patch,
});

const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const no = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
type Answer = ReturnType<typeof ok> | ReturnType<typeof no>;
const reply = {
  row: row('a1'),
  capped: false,
  cost: COST,
  program: PROGRAM,
  command: (() => ok({})) as (path: string, body: unknown) => Answer,
};
const commands = () =>
  call.mock.calls.filter(([method, path]) => method !== 'GET' && !path.endsWith('/preview'));
const lists = () =>
  call.mock.calls.map(([, path]) => path).filter((path) => /referral-list\?/.test(path));
const page = (
  tab: SellerReferralTab = 'rewards',
  patch: Partial<Parameters<typeof SellerReferralView>[0]> = {},
) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <SellerReferralView
        initialTab={tab}
        program={PROGRAM}
        manager
        canOpenSellers
        shop={null}
        csrfToken="csrf-1"
        paging="pages"
        accountId={id('f1')}
        marketId="AU"
        zone="Australia/Brisbane"
        {...patch}
      />
    </NextIntlClientProvider>,
  );
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const dialog = () => within(screen.getByRole('dialog'));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const GOAL = 'Sales the new shop must reach (AUD)';
const publish = async () => {
  const send = dialog().getByRole<HTMLButtonElement>('button', { name: 'Publish' });
  await waitFor(() => expect(send.disabled).toBe(false));
  fireEvent.click(send);
};

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  call.mockReset();
  window.localStorage.clear();
  Object.assign(reply, {
    row: row('a1'),
    capped: false,
    cost: COST,
    program: PROGRAM,
    command: (path: string) =>
      path.endsWith('/decision')
        ? ok(row('a1', { status: 'REJECTED', rejectReason: 'FRAUD', holdReasons: [] }))
        : ok({ ...TERMS, version: 4 }),
  });
  call.mockImplementation((method, path, body) => {
    const answer = ((): Answer => {
      if (path.endsWith('/preview')) return ok(reply.cost);
      if (method !== 'GET') return reply.command(path, body);
      if (path.startsWith('lists/')) return ok({ items: [] });
      if (path.endsWith('seller-referral-terms')) return ok(reply.program);
      if (path.includes('/counts')) return ok({ counts: { all: 7, review: 1 } });
      if (path.includes('seller-referrals/')) return ok(reply.row);
      return ok({
        items: [reply.row],
        total: 1,
        page: 1,
        pageSize: 25,
        paging: 'pages',
        hasNext: false,
        searchCapped: reply.capped,
      });
    })();
    return Promise.resolve(answer);
  });
});
afterEach(cleanup);

describe('the terms', () => {
  it('shows what a referral costs, what the goal leaves, and that delivery is not in it', async () => {
    page();
    expect(await screen.findAllByText('Most this can cost per referral: $125.00')).toHaveLength(2);
    expect(screen.getByText(/leaves us about \$115\.96/)).toBeTruthy();
    expect(screen.getByText(/^This can cost more than a shop leaves us/)).toBeTruthy();
    expect(screen.getByText(/^Free delivery is not included\./)).toBeTruthy();
  });

  it('says that nothing is left when the goal is too small for the card fees', async () => {
    reply.cost = { ...COST, leftMinor: '-120' };
    page();
    expect(await screen.findByText(/leaves us nothing after card fees/)).toBeTruthy();
  });

  it('publishes a change against the version that was read, warnings and all', async () => {
    reply.command = () => ok({ ...TERMS, version: 4, goalMinor: '200000' });
    page();
    type(GOAL, '2000');
    fireEvent.click(button('Publish changes'));
    expect(commands()).toEqual([]);
    expect(dialog().getByText(/^\$2,000\.00 of delivered sales, within 90 days/)).toBeTruthy();
    expect(await dialog().findByText(/^This can cost more than a shop leaves us/)).toBeTruthy();
    await publish();
    await waitFor(() => expect(commands()).toHaveLength(1));
    const [method, path, body] = commands()[0]!;
    expect([method, path]).toEqual(['POST', 'marketing/admin/seller-referral-terms']);
    expect(body).toMatchObject({ expectedVersion: 3, open: true, goalMinor: '200000' });
    await waitFor(() => expect(screen.getByText(/^Version 4, published/)).toBeTruthy());
  });

  it('switches new invites with the save bar, after the dialog says what it means', async () => {
    page();
    fireEvent.click(screen.getByRole('switch', { name: /^New invites/ }));
    expect(commands()).toEqual([]);
    fireEvent.click(button('Publish changes'));
    expect(dialog().getByText('Publish with new invites off?')).toBeTruthy();
    await publish();
    await waitFor(() => expect(commands()[0]?.[2]).toMatchObject({ open: false }));
  });

  it('opens no dialog while a field is wrong, and goes to that field', async () => {
    page();
    type('Days to reach it', '3');
    fireEvent.click(button('Publish changes'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Enter a number of days from 7 to 365.')).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText('Days to reach it')),
    );
  });

  it('offers to load again when another admin published meanwhile', async () => {
    reply.command = () => no(409, 'marketing.changed');
    reply.program = { ...PROGRAM, versions: [{ ...TERMS, version: 9 }] };
    page();
    type(GOAL, '2000');
    fireEvent.click(button('Publish changes'));
    await publish();
    fireEvent.click(await dialog().findByRole('button', { name: 'Load again' }));
    expect(await screen.findByText(/^Version 9, published/)).toBeTruthy();
  });

  it('is read only for a viewer, and where the market has no seller referral', () => {
    page('rewards', { manager: false });
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getByText('Up to 10')).toBeTruthy();
    cleanup();
    page('rewards', { program: { ...PROGRAM, enabled: false, maxRateBps: null } });
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText(/^Seller referral is off in this market/)).toBeTruthy();
    expect(screen.getByText('Off')).toBeTruthy();
    expect(call.mock.calls.some(([, path]) => path.endsWith('/preview'))).toBe(false);
  });

  it('never shows a normal commission it cannot read as 0 %, and publishes no lower one then', () => {
    page('rewards', { program: { ...PROGRAM, maxRateBps: null } });
    expect(screen.queryByText(/normal commission is/)).toBeNull();
    expect(screen.getAllByText(/^The normal commission can’t be read/).length).toBeGreaterThan(0);
    fireEvent.change(screen.getAllByRole('textbox', { name: 'Commission (%)' })[0]!, {
      target: { value: '0' },
    });
    fireEvent.click(button('Publish changes'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getAllByText(/Reload the page, or tell a developer/).length).toBeGreaterThan(0);
    expect(call.mock.calls.some(([, path]) => path.endsWith('/preview'))).toBe(false);
  });

  it('says that rewards wait for the tax ruling, and shows the older versions', () => {
    page('rewards', { program: { ...PROGRAM, rewardsAllowed: false } });
    expect(screen.getByText(/^We are waiting for a tax ruling/)).toBeTruthy();
    fireEvent.click(button('History'));
    expect(screen.getByRole('heading', { name: 'Version 2' })).toBeTruthy();
  });
});

describe('the referrals', () => {
  it('counts on the page tabs, and asks the queue for the longest wait first', async () => {
    page('review');
    expect(await screen.findByRole('tab', { name: 'Needs review (1)' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Referrals (7)' })).toBeTruthy();
    await waitFor(() => expect(lists()).toHaveLength(1));
    expect(lists()[0]).toContain('view=review');
    expect(lists()[0]).toContain('sort=reached');
    expect(await screen.findByText('Maybe the same owner')).toBeTruthy();
  });

  it('names both shops, and one that has no public name yet by its id', async () => {
    reply.row = row('a1', { shopName: null, status: 'JOINED' });
    page('referrals');
    expect(await screen.findByRole('link', { name: 'Sunnybank Spices' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Open the referral of Shop / })).toBeTruthy();
  });

  it('says when a search fits more shops than it can read', async () => {
    reply.capped = true;
    page('referrals');
    expect(await screen.findByText(/^More than 200 shops have this name/)).toBeTruthy();
  });

  it('asks for one shop only', async () => {
    page('referrals', { shop: id('52') });
    await waitFor(() => expect(lists()[0]).toContain(`shop=${id('52')}`));
    expect(screen.getByRole('link', { name: 'Show all referrals' })).toBeTruthy();
  });

  it('keeps a draft of the terms while a list is open', () => {
    page();
    type(GOAL, '2000');
    fireEvent.click(screen.getByRole('tab', { name: /^Needs review/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Rewards' }));
    expect(screen.getByLabelText<HTMLInputElement>(GOAL).value).toBe('2000');
  });
});

describe('one referral', () => {
  const open = async (patch: Parameters<typeof page>[1] = {}) => {
    page('review', patch);
    fireEvent.click(await screen.findByRole('button', { name: /^Open the referral/ }));
    await waitFor(() =>
      expect(call.mock.calls.some(([, path]) => path.endsWith(`referrals/${id('a1')}`))).toBe(true),
    );
    // Nothing can be decided before the answer is on the page.
    await waitFor(() =>
      expect(screen.queryByText(messages['seller-referral'].panel.loading)).toBeNull(),
    );
  };

  it('approves with the version on the screen, and names the doubts', async () => {
    reply.command = () => ok(row('a1', { status: 'REACHED', referrerRewarded: true, version: 8 }));
    await open();
    fireEvent.click(button('Approve…'));
    expect(screen.getByText('You are approving it although we found:')).toBeTruthy();
    fireEvent.click(button('Approve'));
    await waitFor(() =>
      expect(commands()).toEqual([
        [
          'POST',
          `marketing/admin/seller-referrals/${id('a1')}/decision`,
          { expectedVersion: 7, decision: 'approve' },
          'csrf-1',
        ],
      ]),
    );
    expect(await screen.findByText('On its way')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve…' })).toBeNull();
  });

  it.each([
    [
      'the last comparison is old',
      { countedAt: '2026-10-01T00:00:00Z' },
      {},
      /more than a day old/,
    ],
    ['nothing was compared', { countedAt: null }, {}, /more than a day old/],
    [
      'the market is off',
      {},
      { program: { ...PROGRAM, enabled: false } },
      /cannot be approved now/,
    ],
  ] as const)('cannot approve while %s, but can close', async (_name, patch, props, words) => {
    reply.row = row('a1', patch);
    await open(props);
    expect(button('Approve…').disabled).toBe(true);
    expect(screen.getAllByText(words).length).toBeGreaterThan(0);
    expect(button('Close…').disabled).toBe(false);
  });

  it('wants a reason before it closes, and says when a reward is taken back', async () => {
    reply.row = row('a1', { status: 'REACHED', rewardState: 'GIVEN', referrerRewarded: true });
    await open();
    fireEvent.click(button('Close…'));
    expect(screen.getByText(/^Any reward already given ends now/)).toBeTruthy();
    fireEvent.click(button('Close referral'));
    expect(screen.getByText('Choose a reason.')).toBeTruthy();
    expect(commands()).toEqual([]);
    fireEvent.click(screen.getByRole('radio', { name: 'Fraud' }));
    fireEvent.click(button('Close referral'));
    await waitFor(() =>
      expect(commands().map(([, , body]) => body)).toEqual([
        { expectedVersion: 7, decision: 'reject', reason: 'FRAUD' },
      ]),
    );
  });

  it('reads it again instead of deciding when it changed meanwhile', async () => {
    reply.command = () => {
      reply.row = row('a1', { version: 8, holdReasons: ['BANK_ACCOUNT_CHANGED'] });
      return no(409, 'marketing.changed');
    };
    await open();
    fireEvent.click(button('Approve…'));
    fireEvent.click(button('Approve'));
    expect(await screen.findByText(/^This referral changed meanwhile/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect((await screen.findAllByText('Bank account changed')).length).toBeGreaterThan(0);
  });

  it('decides nothing after a change until the referral was read again', async () => {
    await open();
    const usual = call.getMockImplementation()!;
    let answerRead: (value: Answer) => void = () => undefined;
    call.mockImplementation((method, path, body, csrf) => {
      if (path.endsWith('/decision')) return Promise.resolve(no(409, 'marketing.changed'));
      if (path.includes('seller-referrals/')) {
        return new Promise((resolve) => {
          answerRead = resolve;
        });
      }
      return usual(method, path, body, csrf);
    });
    fireEvent.click(button('Approve…'));
    fireEvent.click(button('Approve'));
    await screen.findByText(/^This referral changed meanwhile/);
    expect(button('Approve…').disabled).toBe(true);
    expect(button('Close…').disabled).toBe(true);
    answerRead(ok(row('a1', { version: 8 })));
    await waitFor(() => expect(button('Approve…').disabled).toBe(false));
  });

  it('starts the queue with the longest wait where the list has no sort', async () => {
    page('review', { paging: 'prev-next' });
    await waitFor(() => expect(lists()).toHaveLength(1));
    expect(lists()[0]).toContain('sort=reached&direction=asc');
  });

  it('gives no commands to a viewer, nor on a closed one', async () => {
    await open({ manager: false });
    expect(screen.queryByRole('button', { name: 'Close…' })).toBeNull();
    cleanup();
    reply.row = row('a1', { status: 'REJECTED', rejectReason: 'FRAUD', holdReasons: [] });
    await open();
    expect(screen.queryByRole('button', { name: 'Close…' })).toBeNull();
  });
});

describe('the words', () => {
  it('has one for every value of the API', () => {
    const words = messages['seller-referral'];
    const same = (object: object, values: readonly string[]) =>
      expect(Object.keys(object).sort()).toEqual([...values].sort());
    same(words.status, SELLER_REFERRAL_STATUSES);
    same(words['held-for'], HELD_FOR);
    same(words['held-help'], HELD_FOR);
    same(words['closed-for'], CLOSED_FOR);
    same(words['reward-state'], [...REWARD_STATES, 'WAITS', 'EARLY', 'NEVER']);
    same(words.cost.part, COST_PARTS);
    same(words.cost.finding, COST_FINDINGS);
  });
});
