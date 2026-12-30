// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/buyer-referral',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { ReferralsView, type ReferralGates } from './referrals-view.tsx';
import {
  HOLD_REASONS,
  REJECT_REASONS,
  isBeingPaid,
  isBlock,
  isFixable,
  type CostCheck,
  type Program,
  type ReferralRow,
  type ReferralTab,
  type Terms,
} from './types.ts';

const call = vi.mocked(callApi);
const id = (n: string) => `0190a000-0000-7000-8000-0000000000${n}`;
const TERMS: Terms = {
  id: id('01'),
  version: 3,
  currency: 'AUD',
  publishedAt: '2026-12-20T00:00:00Z',
  enabled: true,
  testMode: true,
  minFirstOrderMinor: '3000',
  qualifyWithinDays: 30,
  maxRewardedPerReferrer: 5,
  monthlyBudgetMinor: '50000',
  referrer: { creditMinor: '1000', coupon: null, points: null },
  referee: { creditMinor: '500', coupon: null, points: null },
};
const PROGRAM: Program = {
  current: TERMS,
  currency: 'AUD',
  timeZone: 'Australia/Brisbane',
  limits: { maxRewardMinor: '2000', maxRewardedPerReferrer: 10, qualifyWithinDays: 30 },
  testModeOnly: false,
  usedInMonthMinor: '1500',
};
const COST: CostCheck = {
  fields: [],
  taxRulingPending: false,
  cost: {
    lines: [
      { kind: 'REFERRER_CREDIT', amountMinor: '1000' },
      { kind: 'REFEREE_CREDIT', amountMinor: '500' },
      { kind: 'FIRST_ORDER_DISCOUNT', amountMinor: '700' },
    ],
    totalMinor: '2200',
    friendsAMonth: 33,
    payback: { orderMinor: '6000', keptMinor: '550', orders: 4 },
  },
  usedInMonthMinor: '1500',
  couponEndsSoon: [],
};
const CHECKED = '2026-12-24T01:00:00Z';
const row = (n: string, patch: Partial<ReferralRow> = {}): ReferralRow => ({
  id: id(n),
  status: 'HELD',
  joinedAt: '2026-12-01T00:00:00Z',
  expiresAt: '2026-12-31T00:00:00Z',
  people: { referrerAccountId: id('c1'), refereeAccountId: id('c2') },
  orderId: id('d1'),
  heldAt: '2026-12-23T00:00:00Z',
  dueAt: null,
  holdReasons: ['SAME_ADDRESS'],
  releaseRequestedAt: null,
  lastCheck: { at: CHECKED, findings: ['SAME_ADDRESS'] },
  rejectReason: null,
  decidedAt: null,
  decidedByPerson: false,
  reopened: null,
  costMinor: '1500',
  terms: {
    version: 3,
    testMode: false,
    minFirstOrderMinor: '3000',
    referrer: TERMS.referrer,
    referee: TERMS.referee,
  },
  ...patch,
});

const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const no = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
type Answer = ReturnType<typeof ok> | ReturnType<typeof no>;
const reply = {
  rows: [] as readonly ReferralRow[],
  cost: COST,
  program: PROGRAM,
  command: (() => ok({})) as (path: string, body: unknown) => Answer,
};
const commands = () =>
  call.mock.calls.filter(([method, path]) => method !== 'GET' && !path.endsWith('/preview'));
const lists = () =>
  call.mock.calls.map(([, path]) => path).filter((path) => path.includes('/referrals?'));

const GATES: ReferralGates = { publisher: true, decider: true, customers: true, orders: true };
const page = (
  tab: ReferralTab = 'rewards',
  gates: Partial<ReferralGates> = {},
  program: Program = PROGRAM,
  customer: string | null = null,
) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <ReferralsView
        initialTab={tab}
        program={program}
        gates={{ ...GATES, ...gates }}
        customer={customer}
        csrfToken="csrf-1"
        paging="pages"
        accountId="acc-1"
        marketId="AU"
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const dialog = () => within(screen.getByRole('dialog'));
/** The dialog's Publish is on once the cost is worked out. */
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
  Object.assign(reply, { rows: [row('a1')], cost: COST, program: PROGRAM, command: () => ok({}) });
  call.mockImplementation((method, path, body) => {
    const answer = ((): Answer => {
      if (path.endsWith('/preview')) return ok(reply.cost);
      if (method !== 'GET') return reply.command(path, body);
      if (path.startsWith('lists/')) return ok({ items: [] });
      if (path.endsWith('/options')) {
        return ok({
          currency: 'AUD',
          timeZone: 'Australia/Brisbane',
          testModeOnly: false,
          promotions: [],
        });
      }
      if (path.includes('/versions')) {
        return ok({ items: [{ ...TERMS, publishedByName: null }], next: null });
      }
      if (path.endsWith('referral-program')) return ok(reply.program);
      if (path.includes('/counts')) return ok({ counts: { all: 7, review: 1 } });
      return ok({
        items: reply.rows,
        total: reply.rows.length,
        page: 1,
        pageSize: 25,
        paging: 'pages',
        hasNext: false,
      });
    })();
    return Promise.resolve(answer);
  });
});
afterEach(cleanup);

describe('the reward', () => {
  it('shows what a friend costs and how many orders pay it back', async () => {
    page();
    expect(await screen.findAllByText('Most this can cost per friend: $22.00')).toHaveLength(2);
    expect(screen.getByText('First-order discount of the friend')).toBeTruthy();
    expect(screen.getByText(/^About 4 orders of \$60\.00 pay it back\./)).toBeTruthy();
    expect(screen.getByText('The monthly budget pays for 33 friends.')).toBeTruthy();
    expect(screen.getByText('Rewards this month: $15.00 of $500.00')).toBeTruthy();
  });

  it('publishes a change against the version that was read, after a dialog that says it', async () => {
    reply.command = () => ok({ ...TERMS, version: 4 });
    page();
    type('Budget a month (AUD)', '600');
    fireEvent.click(button('Publish changes'));
    expect(commands()).toEqual([]);
    expect(dialog().getByText('$600.00 a month')).toBeTruthy();
    await publish();
    await waitFor(() => expect(commands()).toHaveLength(1));
    const [method, path, body] = commands()[0]!;
    expect([method, path]).toEqual(['POST', 'promotions/admin/referral-program/publish']);
    expect(body).toMatchObject({ expectedVersion: 3, enabled: true, monthlyBudgetMinor: '60000' });
    await waitFor(() => expect(screen.getByText(/^Version 4, published/)).toBeTruthy());
  });

  it('warns when friends of a test would start to get real rewards', () => {
    page();
    fireEvent.click(screen.getByRole('switch', { name: /^Test mode/ }));
    fireEvent.click(button('Publish changes'));
    expect(dialog().getByText(/stay a test\. They will not get a reward/)).toBeTruthy();
  });

  it('opens no dialog while a field is wrong, and goes to that field', async () => {
    page();
    type('Budget a month (AUD)', '1');
    fireEvent.click(button('Publish changes'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      screen.getByText('The budget has to pay the rewards of at least one friend.'),
    ).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText('Budget a month (AUD)')),
    );
  });

  it('shows what the cost check found at its field', async () => {
    reply.cost = { ...COST, cost: null, fields: [{ path: 'referrer', code: 'too-much' }] };
    page();
    expect(
      await screen.findByText(
        'Store credit, coupon and points together can be worth at most $20.00.',
      ),
    ).toBeTruthy();
  });

  it('offers to load again when another admin published meanwhile', async () => {
    reply.command = () => no(409, 'promotions.referral-program-changed');
    reply.program = { ...PROGRAM, current: { ...TERMS, version: 9 } };
    page();
    type('Budget a month (AUD)', '600');
    fireEvent.click(button('Publish changes'));
    await publish();
    fireEvent.click(await dialog().findByRole('button', { name: 'Load again' }));
    expect(await screen.findByText(/^Version 9, published/)).toBeTruthy();
  });

  it('stops new invites only after the question, and keeps what is typed', async () => {
    reply.command = () => ok({ ...TERMS, version: 4, enabled: false });
    page();
    type('Budget a month (AUD)', '600');
    fireEvent.click(screen.getByRole('switch', { name: /^New invites/ }));
    expect(commands()).toEqual([]);
    fireEvent.click(button('Stop new invites'));
    await waitFor(() =>
      expect(commands().map(([, path]) => path)).toEqual([
        'promotions/admin/referral-program/turn-off',
      ]),
    );
    await screen.findByText(/^Version 4, published/);
    expect(screen.getByLabelText<HTMLInputElement>('Budget a month (AUD)').value).toBe('600');
  });

  it('does not let an old draft undo a version that another admin published meanwhile', async () => {
    const theirs = { ...TERMS, version: 5, enabled: false, monthlyBudgetMinor: '20000' };
    reply.command = () => ok(theirs);
    page();
    type('Budget a month (AUD)', '600');
    fireEvent.click(screen.getByRole('switch', { name: /^New invites/ }));
    fireEvent.click(button('Stop new invites'));
    expect(await screen.findByText(/^A newer version is published/)).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: /^New invites/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
    reply.program = { ...PROGRAM, current: theirs };
    fireEvent.click(button('Load again'));
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLInputElement>('Budget a month (AUD)').value).toBe('200.00'),
    );
    fireEvent.click(screen.getByRole('switch', { name: /^New invites/ }));
    expect(dialog().getByText('Turn on new invites?')).toBeTruthy();
    expect(dialog().queryByText('This also publishes your unsaved changes.')).toBeNull();
  });

  it('shows what a friend costs in the dialog, and waits for it', async () => {
    page();
    fireEvent.click(screen.getByRole('switch', { name: /^Test mode/ }));
    fireEvent.click(button('Publish changes'));
    expect(dialog().getByRole<HTMLButtonElement>('button', { name: 'Publish' }).disabled).toBe(
      true,
    );
    expect(await dialog().findByText('Most this can cost per friend: $22.00')).toBeTruthy();
    expect(dialog().getByRole<HTMLButtonElement>('button', { name: 'Publish' }).disabled).toBe(
      false,
    );
  });

  it('does not publish without the cost check', async () => {
    page();
    fireEvent.click(screen.getByRole('switch', { name: /^Test mode/ }));
    reply.cost = { ...COST, cost: null, fields: [{ path: 'referrer', code: 'too-much' }] };
    fireEvent.click(button('Publish changes'));
    expect(await dialog().findByText('Check the marked fields.')).toBeTruthy();
    expect(dialog().getByRole<HTMLButtonElement>('button', { name: 'Publish' }).disabled).toBe(
      true,
    );
  });

  it('turns the reward on with its first version, in test mode until the tax ruling', () => {
    page('rewards', {}, { ...PROGRAM, current: null, testModeOnly: true });
    expect(screen.queryByRole('switch', { name: /^New invites/ })).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('switch', { name: /^Test mode/ }).disabled).toBe(
      true,
    );
    expect(button('Publish and turn on')).toBeTruthy();
  });

  it('lets a viewer read the reward and its history, and change nothing', async () => {
    page('rewards', { publisher: false });
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText('$500.00 a month')).toBeTruthy();
    fireEvent.click(button('History'));
    expect(await screen.findByText(/by an admin who left$/)).toBeTruthy();
    expect(call.mock.calls.some(([, path]) => path.endsWith('/preview'))).toBe(false);
  });
});

describe('the referrals', () => {
  it('counts on the page tabs, and asks the queue for the longest wait first', async () => {
    page('review');
    expect(await screen.findByRole('tab', { name: 'Needs review (1)' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Referrals (7)' })).toBeTruthy();
    await waitFor(() => expect(lists()).toHaveLength(1));
    expect(lists()[0]).toContain('view=review');
    expect(lists()[0]).toContain('sort=held');
    expect(await screen.findByText('Same address')).toBeTruthy();
  });

  it('says when one in its return period is decided, with nothing to decide', async () => {
    reply.rows = [
      row('a1', {
        status: 'WAITING',
        heldAt: null,
        holdReasons: [],
        lastCheck: null,
        dueAt: '2027-01-05T00:00:00Z',
      }),
    ];
    page('referrals');
    expect(await screen.findByRole('button', { name: 'In return period' })).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: /^Open referral/ }));
    expect(await screen.findByText('Decided on')).toBeTruthy();
    expect(screen.getByText(/when the order can no longer be returned$/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve…' })).toBeNull();
  });

  it('keeps a draft of the reward while a list is open', () => {
    page();
    type('Budget a month (AUD)', '600');
    fireEvent.click(screen.getByRole('tab', { name: /^Needs review/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Rewards' }));
    expect(screen.getByLabelText<HTMLInputElement>('Budget a month (AUD)').value).toBe('600');
  });

  it('asks for one customer only, and shows no buyers to an admin who may not see customers', async () => {
    page('referrals', {}, PROGRAM, id('c1'));
    await waitFor(() => expect(lists()[0]).toContain(`customer=${id('c1')}`));
    expect(screen.getByRole('link', { name: 'Show all referrals' })).toBeTruthy();
    cleanup();
    reply.rows = [row('a1', { people: null })];
    page('referrals', { customers: false });
    await screen.findByText('Needs review', { selector: 'td *' });
    expect(screen.queryByRole('columnheader', { name: 'Buyers' })).toBeNull();
  });

  it('compares the chosen referrals again and says when one could not be', async () => {
    reply.rows = [row('a1'), row('b2')];
    reply.command = (path) =>
      path.includes(id('b2')) ? no(409, 'promotions.referral-decided') : ok({});
    page('review');
    for (const box of await screen.findAllByRole('checkbox', { name: /^Select Referral/ })) {
      fireEvent.click(box);
    }
    fireEvent.click(button(/^Bulk action/));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Check again' }));
    await waitFor(() =>
      expect(commands().map(([, path]) => path)).toEqual([
        `promotions/admin/referrals/${id('a1')}/check`,
        `promotions/admin/referrals/${id('b2')}/check`,
      ]),
    );
  });
});

describe('one referral', () => {
  /** Where nothing can be decided, so no button says that the referral was read. */
  const look = async (tab: ReferralTab = 'review', gates: Partial<ReferralGates> = {}) => {
    page(tab, gates);
    fireEvent.click(await screen.findByRole('button', { name: /^Open referral/ }));
    // It is read again before anything can be decided.
    await waitFor(() => expect(lists().at(-1)).toContain('pageSize=1&'));
    await new Promise((resolve) => setTimeout(resolve));
  };
  const open = async () => {
    await look();
    await waitFor(() => expect(button('Refuse…').disabled).toBe(false));
  };

  it('approves with the check that was on the screen, and names the doubts', async () => {
    await open();
    fireEvent.click(button('Approve…'));
    expect(screen.getByText('You are approving it although we found:')).toBeTruthy();
    fireEvent.click(button('Approve and pay'));
    await waitFor(() =>
      expect(commands()).toEqual([
        [
          'POST',
          `promotions/admin/referrals/${id('a1')}/release`,
          { seenCheckAt: CHECKED },
          'csrf-1',
        ],
      ]),
    );
  });

  it('shows the new check instead of approving when it changed meanwhile', async () => {
    reply.command = () => {
      reply.rows = [
        row('a1', { lastCheck: { at: '2026-12-25T00:00:00Z', findings: ['SAME_CARD'] } }),
      ];
      return no(409, 'promotions.referral-changed');
    };
    await open();
    fireEvent.click(button('Approve…'));
    fireEvent.click(button('Approve and pay'));
    expect(await screen.findByText(/^This referral was checked again meanwhile/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve and pay' })).toBeNull();
    expect(await screen.findByText('Same payment card')).toBeTruthy();
    expect(screen.getByText('It cannot be approved while this stays true.')).toBeTruthy();
    expect(button('Approve…').disabled).toBe(true);
  });

  it('names every doubt that is overruled, also one the last check did not find', async () => {
    reply.rows = [row('a1', { holdReasons: ['SAME_PHONE', 'BUDGET_USED'] })];
    await open();
    fireEvent.click(button('Approve…'));
    expect(
      screen
        .getAllByRole('listitem')
        .slice(-2)
        .map((one) => one.textContent),
    ).toEqual([
      expect.stringContaining('Same phone number'),
      expect.stringContaining('Same address'),
    ]);
  });

  it.each([
    ['stopped', 'HELD', /^The approval was stopped and nothing was paid/],
    ['given', 'QUALIFIED', 'Approved. The rewards are on their way.'],
    ['too late', 'REJECTED', 'This referral was decided meanwhile.'],
  ] as const)('says that an approval was %s', async (_name, status, words) => {
    reply.command = () => {
      reply.rows = [
        row('a1', {
          status,
          lastCheck: { at: '2026-12-25T00:00:00Z', findings: ['ORDER_ON_HOLD'] },
        }),
      ];
      return ok({});
    };
    await open();
    fireEvent.click(button('Approve…'));
    fireEvent.click(button('Approve and pay'));
    expect(await screen.findByText(words, {}, { timeout: 5000 })).toBeTruthy();
  });

  it('decides nothing before the referral was read again', async () => {
    page('review');
    const line = await screen.findByRole('button', { name: /^Open referral/ });
    reply.rows = [];
    fireEvent.click(line);
    expect(await screen.findByText('This referral could not be loaded.')).toBeTruthy();
    expect(button('Approve…').disabled).toBe(true);
    expect(button('Refuse…').disabled).toBe(true);
  });

  it('wants a reason before it refuses', async () => {
    await open();
    fireEvent.click(button('Refuse…'));
    fireEvent.click(button('Refuse'));
    expect(screen.getByText('Choose a reason.')).toBeTruthy();
    expect(commands()).toEqual([]);
    fireEvent.click(screen.getByRole('radio', { name: 'Not a genuine invite' }));
    fireEvent.click(button('Refuse'));
    await waitFor(() =>
      expect(commands().map(([, path, body]) => [path, body])).toEqual([
        [`promotions/admin/referrals/${id('a1')}/refuse`, { reason: 'NOT_GENUINE' }],
      ]),
    );
  });

  const REFUSED = {
    status: 'REJECTED',
    holdReasons: [],
    heldAt: null,
    lastCheck: null,
    rejectReason: 'SAME_PAYMENT',
    decidedAt: CHECKED,
    costMinor: null,
  } as const;
  const REOPENED = {
    at: '2026-12-26T00:00:00Z',
    from: 'SAME_PAYMENT',
    reason: 'SHARED_CARD',
    ticketRef: 'SUP-1042',
  } as const;

  it('opens a refused one again with a reason and a ticket, and pays nothing', async () => {
    reply.rows = [row('a1', REFUSED)];
    reply.command = () => {
      reply.rows = [
        row('a1', {
          holdReasons: ['REOPENED'],
          lastCheck: { at: CHECKED, findings: ['SAME_CARD'] },
          reopened: REOPENED,
        }),
      ];
      return ok({});
    };
    await look('referrals');
    await waitFor(() => expect(button('Open again…').disabled).toBe(false));
    fireEvent.click(button('Open again…'));
    expect(screen.getByText(/^It was refused for: Same payment card\./)).toBeTruthy();
    fireEvent.click(button('Open again'));
    expect(screen.getByText('Choose a reason.')).toBeTruthy();
    expect(screen.getByText('Enter a ticket reference such as SUP-1042.')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Two different people share one card' }));
    type(/^Support ticket/, '4111 1111 1111 1111');
    fireEvent.click(button('Open again'));
    expect(commands()).toEqual([]);
    expect(document.activeElement).toBe(screen.getByLabelText(/^Support ticket/));
    type(/^Support ticket/, ' SUP-1042 ');
    fireEvent.click(button('Open again'));
    await waitFor(() =>
      expect(commands().map(([, path, body]) => [path, body])).toEqual([
        [
          `promotions/admin/referrals/${id('a1')}/reopen`,
          { reason: 'SHARED_CARD', ticketRef: 'SUP-1042' },
        ],
      ]),
    );
    // It waits for a person now, who may approve over the shared card.
    expect(await screen.findByText('First refused for')).toBeTruthy();
    expect(screen.queryByText('It cannot be approved while this stays true.')).toBeNull();
    expect(button('Refuse…')).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.textContent).toContain('Needs review'));
    // The check on the row is still the automatic refusal: the worker has not looked yet.
    await new Promise((resolve) => setTimeout(resolve, 3200));
    expect(screen.queryByText('The check is finished.')).toBeNull();
    expect(button('Approve…').disabled).toBe(true);
    reply.rows = [
      row('a1', {
        holdReasons: ['REOPENED'],
        lastCheck: { at: '2026-12-26T00:01:00Z', findings: ['SAME_CARD', 'SAME_PHONE'] },
        reopened: REOPENED,
      }),
    ];
    expect(await screen.findByText('The check is finished.', {}, { timeout: 5000 })).toBeTruthy();
    expect(button('Approve…').disabled).toBe(false);
  }, 15_000);

  it('moves the focus to the new state when a refusal takes the buttons away', async () => {
    reply.command = () => {
      reply.rows = [row('a1', REFUSED)];
      return ok({});
    };
    await open();
    button('Refuse…').focus();
    fireEvent.click(button('Refuse…'));
    fireEvent.click(screen.getByRole('radio', { name: 'Not a genuine invite' }));
    fireEvent.click(button('Refuse'));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Refused'));
  });

  it('opens a referral again only once, and only with its order', async () => {
    reply.rows = [row('a1', { ...REFUSED, holdReasons: ['REOPENED'], reopened: REOPENED })];
    await look('referrals');
    expect(screen.queryByRole('button', { name: 'Open again…' })).toBeNull();
    expect(screen.getByText(/^This referral was opened again before/)).toBeTruthy();
    cleanup();
    reply.rows = [row('a1', { ...REFUSED, orderId: null })];
    await look('referrals');
    expect(screen.queryByRole('button', { name: 'Open again…' })).toBeNull();
    expect(screen.getByText(/because its order was not kept\.$/)).toBeTruthy();
    cleanup();
    reply.rows = [row('a1', REFUSED)];
    await look('referrals', { decider: false });
    expect(screen.queryByRole('button', { name: 'Open again…' })).toBeNull();
  });

  it('does not wait for a check that would not run so soon after the last one', async () => {
    reply.rows = [row('a1', { lastCheck: { at: new Date().toISOString(), findings: [] } })];
    await open();
    fireEvent.click(button('Check again'));
    expect(await screen.findByText(/^It was checked less than a minute ago/)).toBeTruthy();
    expect(commands()).toEqual([]);
  });

  it('says that the admin is one of the two buyers', async () => {
    reply.command = () => no(403, 'promotions.own-account');
    await open();
    fireEvent.click(button('Check again'));
    expect(await screen.findByText(/^You are one of the two buyers/)).toBeTruthy();
  });

  it('gives no commands to a viewer, nor while an approved referral is being paid', async () => {
    await look('review', { decider: false });
    expect(screen.queryByRole('button', { name: 'Approve…' })).toBeNull();
    cleanup();
    reply.rows = [row('a1', { releaseRequestedAt: new Date().toISOString() })];
    await look();
    expect(screen.getAllByText('Approved, being paid').length).toBeGreaterThan(0);
    expect(button('Approve…').disabled).toBe(true);
    expect(button('Refuse…').disabled).toBe(true);
  });
});

describe('the words', () => {
  it('has one for every reason', () => {
    const words = messages['buyer-referral'];
    expect(Object.keys(words.rejected).sort()).toEqual([...REJECT_REASONS].sort());
    expect(Object.keys(words.finding).sort()).toEqual(Object.keys(words['finding-help']).sort());
    for (const reason of HOLD_REASONS) expect(words.finding[reason]).toBeTruthy();
  });

  it('separates doubts from what stops an approval, and gives up on a lost one after an hour', () => {
    const blocks = (reopened: boolean) =>
      (['SAME_ADDRESS', 'SAME_CARD', 'BUDGET_USED'] as const).map((one) => isBlock(one, reopened));
    expect(blocks(false)).toEqual([false, true, true]);
    expect(blocks(true)).toEqual([false, false, true]);
    expect([isFixable('BUDGET_USED'), isFixable('SAME_CARD')]).toEqual([true, false]);
    const asked = row('a1', { releaseRequestedAt: CHECKED });
    expect(isBeingPaid(asked, Date.parse(CHECKED) + 59 * 60_000)).toBe(true);
    expect(isBeingPaid(asked, Date.parse(CHECKED) + 60 * 60_000)).toBe(false);
  });
});
