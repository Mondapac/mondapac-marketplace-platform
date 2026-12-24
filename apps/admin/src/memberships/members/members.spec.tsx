// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { visibleNavItems } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { adminNav } from '../../nav.ts';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
// The step-up context takes `callApi` as its default, so one mock answers every JSON call.
const call = vi.hoisted(() => vi.fn());
vi.mock('../../api/client.ts', () => ({ callApi: call }));
const saveFile = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
  promise: vi.fn(
    async (
      work: Promise<unknown>,
      words: { success: (value: never) => string; error: (error: unknown) => string },
    ) => {
      try {
        toast.success(words.success((await work) as never));
      } catch (error) {
        toast.error(words.error(error));
        throw error;
      }
    },
  ),
}));
vi.mock('@mondapac/ui', async (original) => ({
  ...(await original<object>()),
  saveFile,
  toast,
}));

import { ClubCard } from './club-card.tsx';
import { downloadMembers, exportBody } from './members-export.ts';
import { MembersList } from './members-list.tsx';
import {
  DEFAULT_QUERY,
  cleanColumns,
  dayIn,
  fromDayOf,
  isGrantDay,
  listApiPath,
  payloadOf,
  queryOf,
  toDayOf,
  untilFromOf,
  untilToOf,
  type Member,
  type MemberRow,
  type MembersPage,
  type ProgramOption,
} from './types.ts';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const CLUB = id(1);
const SILVER = id(11);
const GOLD = id(12);
const program: ProgramOption = {
  id: CLUB,
  name: 'Buyer club',
  audience: 'buyer',
  status: 'on',
  timeZone: 'Australia/Brisbane',
  plans: [
    { id: id(10), name: 'Bronze', rank: 0, grantable: false, members: [] },
    {
      id: GOLD,
      name: 'Gold',
      rank: 2,
      grantable: true,
      members: [
        { source: 'orders', count: 126 },
        { source: 'pass', count: 58 },
      ],
    },
    {
      id: SILVER,
      name: 'Silver',
      rank: 1,
      grantable: true,
      members: [{ source: 'orders', count: 412 }],
    },
  ],
};
const sellers: ProgramOption = {
  ...program,
  id: id(2),
  name: 'Seller plans',
  audience: 'seller',
  plans: [{ id: id(21), name: 'Pro', rank: 1, grantable: false, members: [] }],
};
const buyer = (n: number, over: Partial<MemberRow> = {}): MemberRow => ({
  rowId: `${CLUB}:${id(n)}`,
  memberId: id(n),
  audience: 'buyer',
  name: 'Sara M.',
  email: 'sara@example.com',
  program: { id: CLUB, name: 'Buyer club' },
  plan: { id: GOLD, key: 'gold', name: 'Gold' },
  source: 'pass',
  since: '2027-03-24T00:00:00Z',
  // The first instant after 24 March in Brisbane.
  until: '2028-03-24T14:00:00Z',
  pause: null,
  activity: { days: 90, spendMinor: '21200', currency: 'AUD', orders: 4 },
  actions: ['view', 'grant', 'pause'],
  ...over,
});
const seller: MemberRow = buyer(200, {
  rowId: `${id(2)}:${id(200)}`,
  audience: 'seller',
  name: 'Cedar Lane',
  email: null,
  program: { id: id(2), name: 'Seller plans' },
  plan: { id: id(21), key: 'pro', name: 'Pro' },
  source: 'admin',
  until: null,
  activity: null,
  actions: ['view', 'change-plan'],
});
const pageOf = (items: readonly MemberRow[], over: Partial<MembersPage> = {}): MembersPage => ({
  items,
  page: 1,
  pageSize: 25,
  total: items.length,
  hasNext: false,
  counts: { all: 597, buyers: 596, sellers: 1, given: 3, 'ending-soon': 2, paused: 1 },
  programs: [program, sellers],
  searchCapped: false,
  buyerNamesHidden: false,
  currency: 'AUD',
  ...over,
});
const ok = (body: unknown) => ({ ok: true, status: 200, body });
const refused = (status: number, code: string, details?: object) => ({
  ok: false,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});

type Answers = Readonly<Record<string, unknown>>;
/** Answers by `METHOD path` (the path without its query); the list and no saved filters otherwise. */
function serve(answers: Answers = {}, page: MembersPage = pageOf([buyer(100), seller])) {
  call.mockImplementation((method: string, path: string) => {
    const key = `${method} ${path.split('?')[0]}`;
    if (key in answers) return Promise.resolve(answers[key]);
    if (key === 'GET memberships/admin/members') return Promise.resolve(ok(page));
    if (key === 'GET lists/admin/saved-filters')
      return Promise.resolve(ok({ items: [], canShare: true }));
    return Promise.resolve(refused(404, 'not-found'));
  });
}
const sent = (method: string, path: string) =>
  call.mock.calls
    .filter((entry) => entry[0] === method && entry[1] === path)
    .map((entry) => entry[2] as unknown);
const lastQuery = () => {
  const paths = call.mock.calls
    .map((entry) => entry[1] as string)
    .filter((path) => path.startsWith('memberships/admin/members?'));
  return Object.fromEntries(new URL(`http://x/${paths.at(-1)}`).searchParams);
};

const ALL_KEYS = ['view', 'grant', 'export'].map((key) => `memberships.member.${key}`);
const wrapped = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );
const mount = (
  options: { paging?: 'pages' | 'prev-next'; permissionKeys?: readonly string[] } = {},
) =>
  wrapped(
    <MembersList
      paging={options.paging ?? 'pages'}
      accountId="acc-1"
      marketId="AU"
      zone="Australia/Sydney"
      permissionKeys={options.permissionKeys ?? ALL_KEYS}
      csrfToken="csrf"
    />,
  );
const click = (name: string | RegExp, role = 'button') =>
  fireEvent.click(screen.getByRole(role, { name }));
const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }));
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
/** A day a plan can be given until, whatever day the test runs on. */
const SOON = dayIn(Date.now() + 40 * 86_400_000, 'Australia/Brisbane');

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function open(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the days of a plan', () => {
  const zone = 'Australia/Sydney';
  it('filters by the last day, and reads the same days back', () => {
    const from = untilFromOf('2028-03-24', zone)!;
    const to = untilToOf('2028-03-24', zone)!;
    // A plan whose last day is 24 March ends at 25 March 00:00: inside; a day either side is not.
    const ends = (day: string) => Date.parse(`${day}T13:00:00.000Z`);
    expect(ends('2028-03-24')).toBeGreaterThanOrEqual(Date.parse(from));
    expect(ends('2028-03-24')).toBeLessThan(Date.parse(to));
    expect(ends('2028-03-23')).toBeLessThan(Date.parse(from));
    expect(ends('2028-03-25')).toBeGreaterThanOrEqual(Date.parse(to));
    expect([fromDayOf(from, zone), toDayOf(to, zone)]).toEqual(['2028-03-24', '2028-03-24']);
  });

  it('takes today to 366 days ahead on the clock of the program', () => {
    // 23 December 20:00 UTC is 24 December in Brisbane.
    const now = Date.parse('2026-12-23T20:00:00Z');
    const good = (day: string) => isGrantDay(day, 'Australia/Brisbane', now);
    expect(['2026-12-23', '2026-12-24', '2027-12-25', '2027-12-26', ''].map(good)).toEqual([
      false,
      true,
      true,
      false,
      false,
    ]);
  });
});

describe('what the list asks', () => {
  it('sends the view, the search, the filters, the sort and the paging', () => {
    const query = { ...DEFAULT_QUERY, q: ' Sara ', filters: { planId: GOLD, minSpend: '100' } };
    const { searchParams } = new URL(`http://x/${listApiPath(query, 'pages')}`);
    expect(Object.fromEntries(searchParams)).toEqual({
      view: 'all',
      q: 'Sara',
      planId: GOLD,
      minSpend: '100',
      sort: 'since',
      direction: 'desc',
      page: '1',
      pageSize: '25',
      paging: 'pages',
    });
  });

  it('saves the view, the filters and the sort, never the search', () => {
    const query = {
      ...DEFAULT_QUERY,
      view: 'given' as const,
      q: 'Sara',
      filters: { source: 'admin' },
      sort: 'until' as const,
      direction: 'asc' as const,
      pageSize: 50,
    };
    const payload = payloadOf(query);
    expect(JSON.stringify(payload)).not.toContain('Sara');
    expect(queryOf(payload, 50)).toEqual({ ...query, q: '' });
    expect(queryOf({ v: 1, view: 'gone' as never, sort: 'name' as never }, 25)).toEqual(
      DEFAULT_QUERY,
    );
  });

  it('keeps the known columns once each, in the chosen order', () => {
    expect(cleanColumns(['until', 'gone', 'source', 'until'])).toEqual(['until', 'source']);
    expect(cleanColumns(undefined)).toEqual(['source', 'spend', 'orders', 'until']);
  });
});

describe('the Members list', () => {
  it('shows each member with its level, way, spend and last day in the program zone', async () => {
    serve();
    mount();
    const row = (await screen.findByRole('link', { name: 'Sara M.' })).closest('tr')!;
    expect(within(row).getByRole('link').getAttribute('href')).toBe(`/customers/${id(100)}`);
    for (const text of ['Gold', 'Pass', '$212.00', 'in 90 days', '4', '24 Mar 2028'])
      expect(within(row).getByText(text)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Cedar Lane' }).getAttribute('href')).toBe(
      `/sellers/${id(200)}`,
    );
    expect(screen.getByText(/^Customers \(596\)/)).toBeTruthy();
  });

  it('counts each level by the way it was got, lowest first, and a tile filters to it', async () => {
    serve();
    mount();
    const tiles = within(await screen.findByRole('list', { name: 'Members of each level' }));
    expect(tiles.getAllByRole('button').map((tile) => tile.textContent)).toEqual([
      'Silver, by orders412',
      'Gold, by orders126',
      'Gold, by pass58',
    ]);
    fireEvent.click(tiles.getByRole('button', { name: /Gold, by pass/ }));
    await waitFor(() => expect(lastQuery()).toMatchObject({ planId: GOLD, source: 'pass' }));
    expect(screen.getByRole('button', { name: 'Remove filter Level is Gold' })).toBeTruthy();
    await waitFor(() =>
      expect(
        tiles.getByRole('button', { name: /Gold, by pass/ }).getAttribute('aria-pressed'),
      ).toBe('true'),
    );
    fireEvent.click(tiles.getByRole('button', { name: /Gold, by pass/ }));
    await waitFor(() => expect(lastQuery()).not.toHaveProperty('planId'));
  });

  it('opens a tab, and asks with Previous and next when the Market pages that way', async () => {
    serve({}, pageOf([buyer(100)], { total: null, hasNext: true }));
    mount({ paging: 'prev-next' });
    await screen.findByRole('link', { name: 'Sara M.' });
    fireEvent.click(screen.getByText(/^Paused \(1\)/));
    await waitFor(() => expect(lastQuery()).toMatchObject({ view: 'paused', paging: 'prev-next' }));
    await waitFor(() =>
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Next' }).disabled).toBe(false),
    );
    click('Next');
    await waitFor(() => expect(lastQuery()).toMatchObject({ page: '2' }));
  });

  it('filters by days and money, and refuses what cannot be asked', async () => {
    serve();
    mount();
    await screen.findByRole('link', { name: 'Sara M.' });
    click(/^Filter/);
    type('Spend from (AUD)', '300');
    type('Spend to (AUD)', '250.50');
    type('Until, from', '2028-03-24');
    click('Apply');
    expect(screen.getByText("This can't be less than the amount in Spend from.")).toBeTruthy();
    type('Spend from (AUD)', '20');
    click('Apply');
    await waitFor(() =>
      expect(lastQuery()).toMatchObject({
        minSpend: '2000',
        maxSpend: '25050',
        untilFrom: '2028-03-23T13:00:00.001Z',
      }),
    );
    expect(screen.getByText('Until, from is 24 Mar 2028')).toBeTruthy();
  });

  it('offers a row only what the API says, and nothing in bulk without its key', async () => {
    serve({}, pageOf([buyer(100, { actions: ['view'] }), seller]));
    mount({ permissionKeys: ['memberships.member.view'] });
    await screen.findByRole('link', { name: 'Sara M.' });
    expect(screen.queryByRole('button', { name: 'Bulk action' })).toBeNull();
    click('Actions for Sara M.');
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'View customer',
    ]);
  });

  it('says why nothing shows: no match, no access, no answer', async () => {
    serve({}, pageOf([]));
    mount();
    expect(await screen.findByText('No members yet')).toBeTruthy();
    cleanup();
    serve({ 'GET memberships/admin/members': refused(403, 'access.denied') });
    mount();
    expect(await screen.findByText("You don't have access to club members.")).toBeTruthy();
    cleanup();
    serve({ 'GET memberships/admin/members': refused(503, 'memberships.unavailable') });
    mount();
    expect(await screen.findByText("Members couldn't be loaded.")).toBeTruthy();
  });

  it('says when names are hidden, and names the member by its id', async () => {
    serve({}, pageOf([buyer(100, { name: null, email: null })], { buyerNamesHidden: true }));
    mount();
    expect(await screen.findByRole('link', { name: 'Customer 00000100' })).toBeTruthy();
    expect(screen.getByText(/Customer names are hidden/)).toBeTruthy();
  });
});

describe('giving one customer a level', () => {
  const PATH = `memberships/admin/members/${id(100)}/grant`;
  const openDialog = async () => {
    mount();
    await screen.findByRole('link', { name: 'Sara M.' });
    click('Actions for Sara M.');
    click('Give a level…', 'menuitem');
  };

  it('asks for the level, the last day and a reason, and sends them with the session token', async () => {
    serve({ [`POST ${PATH}`]: ok({ moveId: null, moved: 1, skipped: 0, request: null }) });
    await openDialog();
    expect(
      within(screen.getByLabelText('Level'))
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Silver', 'Gold']);
    click('Give the level');
    expect(screen.getByText('Choose a day from today to 366 days ahead.')).toBeTruthy();
    expect(screen.getByText('Enter a reason of 1 to 500 characters.')).toBeTruthy();
    expect(sent('POST', PATH)).toEqual([]);
    type('Level', GOLD);
    type('Last day', SOON);
    type('Reason', ' Late delivery ');
    click('Give the level');
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      PATH,
      { planId: GOLD, until: SOON, reason: 'Late delivery' },
      'csrf',
    );
    expect(toast.success.mock.calls[0]?.[0]).toBe('Sara M. now has Gold.');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    [
      refused(400, 'validation.failed', { fields: [{ path: 'planId', code: 'has-as-much' }] }),
      'The customer already has as much, for as long or longer.',
    ],
    [
      refused(409, 'memberships.grant-limit', { limit: 20, used: 20 }),
      /You can give a level to 20 customers a day, and 20 are used today/,
    ],
    [refused(403, 'access.denied'), 'You do not have permission to do this.'],
  ])('keeps the form and says why it was refused (%#)', async (answer, words) => {
    serve({ [`POST ${PATH}`]: answer });
    await openDialog();
    type('Last day', SOON);
    type('Reason', 'Sorry');
    click('Give the level');
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.getByLabelText<HTMLTextAreaElement>('Reason').value).toBe('Sorry');
  });

  it('says that a second admin decides when the day is used up', async () => {
    serve({
      [`POST ${PATH}`]: ok({
        moveId: null,
        moved: 0,
        skipped: 0,
        request: { id: id(900), number: 41 },
      }),
    });
    await openDialog();
    type('Last day', SOON);
    type('Reason', 'Sorry');
    click('Give the level');
    await waitFor(() => expect(toast.info).toHaveBeenCalled());
    expect(toast.info.mock.calls[0]?.[0]).toContain('SR-41');
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('a bulk change', () => {
  const preview = {
    plan: { id: GOLD, key: 'gold', name: 'Gold' },
    endsAt: '2028-03-24T14:00:00Z',
    members: 2,
    up: 1,
    down: 0,
    newEnd: 1,
    skipped: { paused: 1, hasAsMuch: 0 },
    from: [{ plan: { id: SILVER, key: 'silver', name: 'Silver' }, members: 1 }],
    limit: { perDay: 20, used: 3 },
    needsReview: false,
  };
  const page = pageOf([buyer(100), buyer(101, { name: 'Ana' }), seller]);
  const ask = async () => {
    mount();
    await screen.findByRole('link', { name: 'Sara M.' });
    for (const name of ['Select Sara M.', 'Select Ana', 'Select Cedar Lane']) tick(name);
    click('Bulk action');
    click(/^Give a level…/, 'menuitem');
    expect(screen.getByText(/1 selected seller is left out/)).toBeTruthy();
    type('Level', GOLD);
    type('Last day', SOON);
    type('Reason', 'Festival');
    click('Continue');
  };
  const MEMBERS = 'memberships/admin/members';
  const memberIds = [id(100), id(101)];

  it('shows the count and the effect first, then changes the buyers, and offers the undo', async () => {
    serve(
      {
        [`POST ${MEMBERS}/bulk-move/preview`]: ok(preview),
        [`POST ${MEMBERS}/bulk-move`]: ok({ moveId: id(800), moved: 2, skipped: 1, request: null }),
        [`POST ${MEMBERS}/bulk-moves/${id(800)}/undo`]: ok({ undone: 1, left: 1 }),
      },
      page,
    );
    await ask();
    expect(await screen.findByRole('dialog', { name: 'Change 2 customers?' })).toBeTruthy();
    expect(screen.getByText('Now on Silver')).toBeTruthy();
    expect(sent('POST', `${MEMBERS}/bulk-move`)).toEqual([]);
    expect(sent('POST', `${MEMBERS}/bulk-move/preview`)).toEqual([
      { planId: GOLD, until: SOON, memberIds },
    ]);
    click('Change 2 customers');
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(sent('POST', `${MEMBERS}/bulk-move`)).toEqual([
      { planId: GOLD, until: SOON, reason: 'Festival', memberIds },
    ]);
    const [words, options] = toast.success.mock.calls[0] as [
      string,
      { action: { label: string; onClick: () => void } },
    ];
    expect(words).toBe('2 customers changed.');
    options.action.onClick();
    fireEvent.click(await screen.findByRole('button', { name: 'Undo the change' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(2));
    expect(toast.success.mock.calls[1]).toEqual([
      '1 customer went back.',
      { id: 'member-move', description: '1 was changed since and is left alone.' },
    ]);
  });

  it('says before sending that all of it goes to a second admin, and goes back when nobody changes', async () => {
    serve(
      {
        [`POST ${MEMBERS}/bulk-move/preview`]: ok({
          ...preview,
          needsReview: true,
          limit: { perDay: 20, used: 19 },
        }),
      },
      page,
    );
    await ask();
    expect(await screen.findByText(/All of this change goes to a second admin/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send for review' })).toBeTruthy();
    cleanup();
    serve({ [`POST ${MEMBERS}/bulk-move/preview`]: ok({ ...preview, members: 0 }) }, page);
    await ask();
    expect(await screen.findByText(/Nobody would change/)).toBeTruthy();
    expect(sent('POST', `${MEMBERS}/bulk-move`)).toEqual([]);
  });

  it('does not run on all matching rows', async () => {
    serve({}, pageOf([buyer(100)], { total: 300 }));
    mount();
    await screen.findByRole('link', { name: 'Sara M.' });
    tick('Select Sara M.');
    click('Select all 300 matching');
    click('Bulk action');
    expect(screen.getByRole('menuitem', { name: /Give a level/ })).toHaveProperty('ariaDisabled');
    fireEvent.click(screen.getByRole('menuitem', { name: /Give a level/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('lists the newest changes with an Undo only while one stands', async () => {
    const move = {
      id: id(800),
      program: { id: CLUB, name: 'Buyer club' },
      plan: { id: GOLD, key: 'gold', name: 'Gold' },
      endsAt: '2028-03-24T14:00:00Z',
      reason: 'Festival',
      members: 34,
      movedAt: '2027-03-01T00:00:00Z',
      reviewed: true,
      undoneAt: null,
    };
    serve({
      [`GET ${MEMBERS}/bulk-moves`]: ok({
        moves: [move, { ...move, id: id(801), undoneAt: '2027-03-02T00:00:00Z' }],
      }),
    });
    mount();
    await screen.findByRole('link', { name: 'Sara M.' });
    click('Bulk changes');
    expect(await screen.findAllByText('34 customers: Gold, until 24 Mar 2028')).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Undo Gold for 34 customers' })).toHaveLength(1);
    expect(screen.getByText('Undone')).toBeTruthy();
  });
});

describe('pausing the club', () => {
  const PATH = `memberships/admin/members/${id(100)}/pause`;
  it('needs a reason to pause and none to start again', async () => {
    serve({ [`POST ${PATH}`]: ok({ paused: true }) });
    mount();
    await screen.findByRole('link', { name: 'Sara M.' });
    click('Actions for Sara M.');
    click('Pause the club…', 'menuitem');
    click('Pause the club');
    expect(screen.getByText('Enter a reason.')).toBeTruthy();
    type('Reason', 'Abuse');
    click('Pause the club');
    await waitFor(() =>
      expect(sent('POST', PATH)).toEqual([{ programId: CLUB, paused: true, reason: 'Abuse' }]),
    );
    cleanup();
    call.mockClear();
    serve(
      { [`POST ${PATH}`]: ok({ paused: false }) },
      pageOf([
        buyer(100, {
          pause: { at: '2027-01-01T00:00:00Z', reason: 'Abuse' },
          actions: ['view', 'resume'],
        }),
      ]),
    );
    mount();
    await screen.findByRole('link', { name: 'Sara M.' });
    click('Actions for Sara M.');
    click('Start the club again…', 'menuitem');
    click('Start again');
    await waitFor(() => expect(sent('POST', PATH)).toEqual([{ programId: CLUB, paused: false }]));
  });
});

describe('the export', () => {
  const file = (body: string, type = 'text/csv; charset=utf-8') =>
    new Response(body, {
      status: 200,
      headers: { 'content-type': type, 'content-disposition': 'attachment; filename="m.csv"' },
    });
  const body = exportBody({
    format: 'csv',
    columns: ['until', 'source'],
    query: DEFAULT_QUERY,
    rowIds: null,
  });

  it('names the ticked rows, or the filter for all, and the columns shown', () => {
    expect(body).toEqual({
      format: 'csv',
      columns: 'until,source,email,paused,member-id',
      view: 'all',
      sort: 'since',
      direction: 'desc',
    });
    expect(
      exportBody({ format: 'xlsx', columns: [], query: DEFAULT_QUERY, rowIds: ['a:b'] }),
    ).toEqual({ format: 'xlsx', columns: 'email,paused,member-id', rowIds: ['a:b'] });
  });

  it('fits the ticked rows of the largest selection in one request the relay takes', () => {
    const rowIds = Array.from({ length: 200 }, (_, n) => `${CLUB}:${id(n)}`);
    const largest = exportBody({
      format: 'xlsx',
      columns: ['source', 'spend', 'orders', 'until', 'since', 'program'],
      query: DEFAULT_QUERY,
      rowIds,
    });
    expect(JSON.stringify(largest).length).toBeLessThan(16 * 1024);
  });

  it('asks the code once, sends again and saves the file', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'second-factor.required' }), { status: 403 }),
      )
      .mockResolvedValueOnce(file('A,B\r\n1,2\r\n3,4\r\n'));
    vi.stubGlobal('fetch', fetcher);
    const prove = vi.fn(() => Promise.resolve('verified' as const));
    await expect(downloadMembers(body, 'csrf', prove)).resolves.toBe(2);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(saveFile).toHaveBeenCalledWith(expect.any(Blob), 'm.csv');
  });

  it.each([
    [413, { code: 'batch.too-large', details: { max: 10000 } }, 'too-large'],
    [
      400,
      { code: 'validation.failed', details: { fields: [{ path: 'q', code: 'too-broad' }] } },
      'too-broad',
    ],
    [403, { code: 'access.denied' }, 'denied'],
    [503, {}, 'unavailable'],
  ])('saves nothing on a %i and says why', async (status, answer, problem) => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(JSON.stringify(answer), { status })));
    await expect(
      downloadMembers(body, 'csrf', () => Promise.resolve('not-asked')),
    ).rejects.toMatchObject({ problem });
    expect(saveFile).not.toHaveBeenCalled();
  });

  it('does not save a page that is not the file', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(file('<html>', 'text/html')));
    await expect(
      downloadMembers(body, 'csrf', () => Promise.resolve('not-asked')),
    ).rejects.toMatchObject({ problem: 'unavailable' });
    expect(saveFile).not.toHaveBeenCalled();
  });
});

describe('the Club card of a customer', () => {
  const PATH = `GET memberships/admin/members/${id(100)}`;
  const member = (over: Partial<Member> = {}): Member => ({
    memberId: id(100),
    audience: 'buyer',
    name: 'Sara M.',
    rows: [buyer(100, { source: 'admin' })],
    programs: [program],
    sources: [
      {
        programId: CLUB,
        plan: { id: GOLD, key: 'gold', name: 'Gold' },
        kind: 'admin',
        startsAt: '2027-03-24T00:00:00Z',
        endsAt: '2028-03-24T14:00:00Z',
        reason: 'Late delivery',
      },
    ],
    changes: [
      {
        from: { id: SILVER, key: 'silver', name: 'Silver' },
        to: { id: GOLD, key: 'gold', name: 'Gold' },
        at: '2027-03-24T00:00:00Z',
        byAdmin: true,
      },
    ],
    mayGrant: true,
    ...over,
  });
  const card = () =>
    wrapped(
      <ClubCard accountId={id(100)} name="Sara M." zone="Australia/Sydney" csrfToken="csrf" />,
    );

  it('shows the level, how and until when, what counts, and the last change', async () => {
    serve({ [PATH]: ok(member()) });
    card();
    for (const text of [
      'Gold, given by an admin',
      '24 Mar 2028',
      'Late delivery',
      '4 orders, $212.00 in 90 days',
      '24 Mar 2027: from Silver to Gold, by an admin',
    ])
      expect(await screen.findByText(text)).toBeTruthy();
    expect(call.mock.calls[0]?.[1]).toBe(`memberships/admin/members/${id(100)}?audience=buyer`);
    expect(screen.getByRole('button', { name: 'Give a level…' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pause the club…' })).toBeTruthy();
  });

  it('shows no button the admin may not use, and says that the program is off', async () => {
    serve({
      [PATH]: ok(
        member({
          rows: [],
          sources: [],
          changes: [],
          mayGrant: false,
          programs: [{ ...program, status: 'off' }],
        }),
      ),
    });
    card();
    expect(await screen.findByText('Not in the club yet.')).toBeTruthy();
    expect(screen.getByText('Program off')).toBeTruthy();
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('is not there without a buyer program, and says when it could not be read', async () => {
    serve({ [PATH]: ok(member({ programs: [], rows: [] })) });
    const { container } = card();
    await waitFor(() => expect(container.textContent).toBe(''));
    cleanup();
    serve({ [PATH]: refused(503, 'memberships.unavailable') });
    card();
    expect(await screen.findByText("The club couldn't be loaded.")).toBeTruthy();
  });
});

describe('the menu', () => {
  it('shows Members to an admin with its own key only', () => {
    const shown = (keys: readonly string[]) =>
      visibleNavItems(adminNav, new Set(keys)).some((item) => item.id === 'membership-members');
    expect(shown(['memberships.member.view'])).toBe(true);
    expect(shown(['memberships.plan.view'])).toBe(false);
  });
});
