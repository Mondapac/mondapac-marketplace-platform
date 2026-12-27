// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
// The step-up context takes `callApi` as its default, so one mock answers every JSON call.
const call = vi.hoisted(() => vi.fn());
vi.mock('../../api/client.ts', () => ({ callApi: call }));
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
  promise: vi.fn(),
}));
vi.mock('@mondapac/ui', async (original) => ({ ...(await original<object>()), toast }));

import { PointsSections } from '../points-sections.tsx';
import { PointsReport } from '../report/report-view.tsx';
import type { PointsLiability } from '../report/types.ts';
import { PointsMemberPage } from './member-view.tsx';
import { PointsMembersList } from './members-list.tsx';
import {
  DEFAULT_QUERY,
  cleanColumns,
  exportBody,
  fromDayOf,
  joinedFromOf,
  joinedToOf,
  listApiPath,
  needsSecondAdmin,
  payloadOf,
  queryOf,
  toDayOf,
  type CorrectionLimits,
  type PointsEntry,
  type PointsMember,
  type PointsMembersPage,
  type PointsMemberView,
} from './types.ts';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const SARA: PointsMember = {
  accountId: id(100),
  name: 'Sara M.',
  email: 'sara@example.test',
  available: '1250',
  pending: '40',
  joinedAt: '2026-11-01T02:00:00Z',
  closedAt: null,
  lastChange: { kind: 'FINAL', at: '2026-12-20T02:00:00Z' },
  actions: ['view', 'correct'],
};
const LEFT: PointsMember = {
  ...SARA,
  accountId: id(101),
  name: null,
  email: null,
  available: '-20',
  pending: '0',
  closedAt: '2026-12-01T02:00:00Z',
  lastChange: null,
  actions: ['view'],
};
const pageOf = (
  items: readonly PointsMember[],
  over: Partial<PointsMembersPage> = {},
): PointsMembersPage => ({
  items,
  page: 1,
  pageSize: 25,
  total: items.length,
  hasNext: false,
  counts: { all: 2, usable: 1, waiting: 1, short: 1, closed: 1 },
  open: true,
  searchCapped: false,
  names: 'shown',
  ...over,
});
const ENTRY: PointsEntry = {
  seq: '3',
  kind: 'FINAL',
  at: '2026-12-20T02:00:00Z',
  availableDelta: '50',
  pendingDelta: '-50',
  availableAfter: '1250',
  pendingAfter: '40',
  orderId: id(7),
  activity: null,
  reward: null,
  correction: null,
};
const LIMITS: CorrectionLimits = {
  maxPoints: 50_000,
  buyerMonth: { limit: 2_000, used: 1_500 },
  staffMonth: { limit: 20_000, used: 0 },
};
const viewOf = (over: Partial<PointsMemberView> = {}): PointsMemberView => ({
  member: SARA,
  worthMinor: '1042',
  currency: 'AUD',
  open: true,
  names: 'shown',
  entries: [ENTRY],
  next: null,
  limits: LIMITS,
  ...over,
});

const ok = (body: unknown) => ({ ok: true, status: 200, body });
const refused = (status: number, code: string, details?: object) => ({
  ok: false,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
function serve(answers: Readonly<Record<string, unknown>>) {
  call.mockImplementation((method: string, path: string) => {
    const key = `${method} ${path.split('?')[0]}`;
    if (key in answers) return Promise.resolve(answers[key]);
    if (key === 'GET lists/admin/saved-filters')
      return Promise.resolve(ok({ items: [], canShare: true }));
    return Promise.resolve(refused(404, 'not-found'));
  });
}
const bodies = (path: string) =>
  call.mock.calls.filter((entry) => entry[1] === path).map((entry) => entry[2] as unknown);
const lastPath = (start: string) =>
  call.mock.calls
    .map((entry) => entry[1] as string)
    .filter((path) => path.startsWith(start))
    .at(-1);
const wrapped = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );
const click = (name: string | RegExp, role = 'button') =>
  fireEvent.click(screen.getByRole(role, { name }));
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const typePoints = (value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: 'Points' }), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function open(this: HTMLDialogElement) {
    this.open = true;
  };
  Element.prototype.scrollIntoView = () => undefined;
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(cleanup);

describe('what the members list asks for', () => {
  const zone = 'Australia/Sydney';
  it('takes both days of joining whole, and reads the same days back', () => {
    const [from, to] = [joinedFromOf('2026-12-01', zone)!, joinedToOf('2026-12-24', zone)!];
    expect([from, to]).toEqual(['2026-11-30T13:00:00.000Z', '2026-12-24T13:00:00.000Z']);
    expect([fromDayOf(from, zone), toDayOf(to, zone)]).toEqual(['2026-12-01', '2026-12-24']);
  });

  it('sends the view, the search, the filters, the sort and the paging', () => {
    const query = {
      ...DEFAULT_QUERY,
      view: 'short' as const,
      q: ' sara ',
      filters: { maxPoints: '-5' },
    };
    expect(listApiPath(query, 'prev-next')).toBe(
      'loyalty/admin/members?view=short&q=sara&maxPoints=-5&sort=available&direction=desc&page=1&pageSize=25&paging=prev-next',
    );
    // The search may hold a name: it is not saved.
    // The API refuses a document without its sort, also when it is the default.
    expect(payloadOf(query)).toEqual({
      v: 1,
      view: 'short',
      filters: { maxPoints: '-5' },
      sort: 'available',
      direction: 'desc',
    });
    expect(queryOf(payloadOf(query), 50)).toEqual({ ...query, q: '', pageSize: 50 });
    expect(cleanColumns(['joined', 'name', 'joined'])).toEqual(['joined']);
  });

  it('exports the ticked rows, or what the filter matches', () => {
    const base = { format: 'csv' as const, columns: ['pending'] as const, query: DEFAULT_QUERY };
    expect(exportBody({ ...base, rowIds: [id(100)] })).toEqual({
      format: 'csv',
      columns: 'pending,email,closed,member-id',
      rowIds: [id(100)],
    });
    expect(exportBody({ ...base, rowIds: null })).toMatchObject({ view: 'all', sort: 'available' });
  });
});

describe('the members list', () => {
  const ALL = ['loyalty.member.view', 'loyalty.member.export', 'loyalty.points.correct'];
  const mount = (
    page: PointsMembersPage | { readonly ok: false } = pageOf([SARA, LEFT]),
    keys: readonly string[] = ALL,
  ) => {
    serve({ 'GET loyalty/admin/members': 'ok' in page ? page : ok(page) });
    wrapped(
      <PointsMembersList
        paging="pages"
        accountId="acc-1"
        marketId="AU"
        zone="Australia/Sydney"
        permissionKeys={keys}
        csrfToken="csrf"
      />,
    );
  };

  it('shows the points, who is below zero and who left, and the way to each', async () => {
    mount();
    const link = await screen.findByRole('link', { name: 'Sara M.' });
    expect(link.getAttribute('href')).toBe(`/points-program/members/${id(100)}`);
    const table = within(screen.getByRole('table'));
    expect(table.getByText('1,250')).toBeTruthy();
    expect(table.getByText('Points ready to use')).toBeTruthy();
    expect(table.getByText('Deleted account 00000101')).toBeTruthy();
    expect(table.getByText('Account deleted 1 Dec 2026')).toBeTruthy();
    expect(table.getByText('Below zero')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Has waiting points (1)' })).toBeTruthy();
  });

  it('offers a row only what the API says, and the file only with its key', async () => {
    mount();
    await screen.findByRole('link', { name: 'Sara M.' });
    click('Actions for Sara M.');
    expect(screen.getByRole('menuitem', { name: 'Correct points…' })).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    click('Actions for Deleted account 00000101');
    expect(screen.queryByRole('menuitem', { name: 'Correct points…' })).toBeNull();
    expect(screen.getByRole('button', { name: /Bulk action/ })).toBeTruthy();
    cleanup();
    mount(undefined, ['loyalty.member.view']);
    await screen.findByRole('link', { name: 'Sara M.' });
    expect(screen.queryByRole('button', { name: /Bulk action/ })).toBeNull();
  });

  it('filters by points and by day, and refuses what cannot be asked', async () => {
    mount();
    await screen.findByRole('link', { name: 'Sara M.' });
    click(/^Filter/);
    type('Points to use, at least', '10');
    type('Points to use, at most', '5');
    type('Waiting points, at least', '-1');
    click('Apply');
    expect(screen.getByText("The most can't be less than the least.")).toBeTruthy();
    expect(screen.getByText('Enter a whole number.')).toBeTruthy();
    type('Points to use, at least', '-10');
    type('Waiting points, at least', '');
    type('Joined from', '2026-12-01');
    click('Apply');
    await waitFor(() => expect(lastPath('loyalty/admin/members?')).toContain('minPoints=-10'));
    expect(lastPath('loyalty/admin/members?')).toContain('joinedFrom=2026-11-30T13');
    expect(await screen.findByText('Joined from is 1 Dec 2026')).toBeTruthy();
  });

  it('says that the program is off and that names are hidden', async () => {
    mount(pageOf([{ ...SARA, name: null, email: null }], { open: false, names: 'hidden' }));
    expect(await screen.findByRole('link', { name: 'Customer 00000100' })).toBeTruthy();
    expect(screen.getByText(/The points program is off in this Market/)).toBeTruthy();
    expect(screen.getByText(/Customer names are hidden/)).toBeTruthy();
  });

  it('pages without a total where the Market asks for it, and names a cut search', async () => {
    serve({
      'GET loyalty/admin/members': ok(
        pageOf([SARA], { total: null, hasNext: true, searchCapped: true, names: 'unavailable' }),
      ),
    });
    wrapped(
      <PointsMembersList
        paging="prev-next"
        accountId="acc-1"
        marketId="AU"
        zone="Australia/Sydney"
        permissionKeys={ALL}
        csrfToken="csrf"
      />,
    );
    await screen.findByRole('link', { name: 'Sara M.' });
    expect(screen.getByText(messages['points-program'].members['names-unavailable'])).toBeTruthy();
    click(/^Next/);
    await waitFor(() =>
      expect(lastPath('loyalty/admin/members?')).toContain('page=2&pageSize=25&paging=prev-next'),
    );
  });

  it('says why nothing shows: no member, no access, no answer', async () => {
    mount(pageOf([]));
    expect(await screen.findByText('No members yet')).toBeTruthy();
    cleanup();
    mount(refused(403, 'access.denied') as { ok: false });
    expect(await screen.findByText(/You don't have access to the members/)).toBeTruthy();
    cleanup();
    mount(refused(503, 'loyalty.unavailable') as { ok: false });
    expect(await screen.findByText("Members couldn't be loaded.")).toBeTruthy();
  });
});

describe('one member', () => {
  const PATH = `loyalty/admin/members/${id(100)}`;
  const mount = (view = viewOf(), props: { correcting?: boolean } = {}) =>
    wrapped(
      <PointsMemberPage
        initial={view}
        mayOpen={{ customer: true, order: true }}
        zone="Australia/Sydney"
        csrfToken="csrf"
        {...props}
      />,
    );

  it('shows the balance, its worth and each change with what caused it', () => {
    mount(
      viewOf({
        entries: [
          ENTRY,
          { ...ENTRY, seq: '2', orderId: null, activity: 'NEW_SHOP' },
          { ...ENTRY, seq: '2a', orderId: null, invite: 'referrer' },
          { ...ENTRY, seq: '2b', orderId: null, kind: 'PENDING', invite: 'friend' },
          { ...ENTRY, seq: '2c', orderId: null, kind: 'REVERSAL', shop: true },
          {
            ...ENTRY,
            seq: '1',
            orderId: null,
            kind: 'SPEND',
            reward: 'COUPON',
            availableDelta: '-50',
          },
          { ...ENTRY, seq: '1b', orderId: null, kind: 'SPEND', reward: 'COUPON' },
          {
            ...ENTRY,
            seq: '0',
            orderId: null,
            kind: 'CORRECTION',
            availableDelta: '-20',
            pendingDelta: '0',
            correction: {
              id: id(9),
              points: -20,
              reason: 'MISUSE',
              note: null,
              byName: 'Maryam',
              systemRequestId: id(8),
            },
          },
        ],
      }),
    );
    expect(screen.getByText('Worth up to $10.42 in rewards')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Order 00000007' })).toBeTruthy();
    for (const text of [
      'New store, ready to use',
      'Invited a friend, ready to use',
      'Joined by an invite, waiting',
      'Extra points from the store, taken back',
      'Used for a coupon',
      "Given back, the reward couldn't be made",
      'Taken by an admin',
    ])
      expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByText('Misuse of the program, approved by Maryam')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the request' })).toBeTruthy();
    expect(screen.getAllByText('+50').length).toBe(6);
  });

  it('adds the older changes under the newest', async () => {
    serve({ [`GET ${PATH}`]: ok(viewOf({ entries: [{ ...ENTRY, seq: '1' }] })) });
    mount(viewOf({ next: '3' }));
    click('Show older changes');
    await waitFor(() => expect(screen.queryByText('Show older changes')).toBeNull());
    expect(lastPath(PATH)).toBe(`${PATH}?before=3`);
    expect(screen.getAllByText('Points ready to use')).toHaveLength(2);
  });

  it('has no correction without the key, while the program is off, or for who left', () => {
    mount(viewOf({ limits: null }));
    expect(screen.queryByRole('button', { name: 'Correct points…' })).toBeNull();
    cleanup();
    mount(viewOf({ open: false }));
    expect(screen.queryByRole('button', { name: 'Correct points…' })).toBeNull();
    cleanup();
    mount(viewOf({ member: LEFT, limits: null }));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Deleted account 00000101');
    expect(screen.queryByRole('button', { name: 'Correct points…' })).toBeNull();
    expect(screen.queryByRole('link', { name: /customer/i })).toBeNull();
  });

  it('corrects with a reason and a note, once for one request, and reads the page again', async () => {
    serve({
      [`POST ${PATH}/corrections`]: refused(0, 'network'),
      [`GET ${PATH}`]: ok(viewOf({ member: { ...SARA, available: '1350' } })),
    });
    mount(undefined, { correcting: true });
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Give points' }));
    expect(dialog.getByText('Enter a whole number above zero.')).toBeTruthy();
    expect(dialog.getByText('Write a note of 1 to 500 characters.')).toBeTruthy();
    expect(bodies(`${PATH}/corrections`)).toEqual([]);
    typePoints('100');
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'SERVICE_PROBLEM' } });
    type('Note for the admins', ' Late order ');
    expect(dialog.getByText('1,250 now, 1,350 after this')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Give points' }));
    expect(await dialog.findByText(/The connection failed/)).toBeTruthy();
    serve({
      [`POST ${PATH}/corrections`]: ok({ corrected: true, available: '1350', request: null }),
      [`GET ${PATH}`]: ok(viewOf({ member: { ...SARA, available: '1350' } })),
    });
    fireEvent.click(dialog.getByRole('button', { name: 'Give points' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const sent = bodies(`${PATH}/corrections`) as { requestKey: string }[];
    expect(sent[0]).toMatchObject({ points: 100, reason: 'SERVICE_PROBLEM', note: 'Late order' });
    expect(sent[1]).toEqual(sent[0]);
    expect(await screen.findByText('1,350')).toBeTruthy();
  });

  it('keeps its key after a lost answer until the balance was read again', async () => {
    const send = (points: string, note: string) => {
      typePoints(points);
      fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'OTHER' } });
      type('Note for the admins', note);
      click('Give points');
    };
    const answers = {
      [`POST ${PATH}/corrections`]: refused(0, 'network') as unknown,
      [`GET ${PATH}`]: refused(0, 'network') as unknown,
    };
    serve(answers);
    mount(undefined, { correcting: true });
    send('100', 'one');
    await screen.findByText(/The connection failed/);
    type('Note for the admins', 'two');
    click('Give points');
    await waitFor(() => expect(bodies(`${PATH}/corrections`)).toHaveLength(2));
    await waitFor(() => screen.getByText(/The connection failed/));
    // Closed, and the balance could not be read: still the same key, so the API sees the first try.
    click('Cancel');
    const again = await screen.findByRole('button', { name: 'Correct points…' });
    await waitFor(() => expect(again.hasAttribute('disabled')).toBe(false));
    answers[`POST ${PATH}/corrections`] = refused(409, 'idempotency.key-reused');
    answers[`GET ${PATH}`] = ok(viewOf());
    fireEvent.click(again);
    send('150', 'three');
    expect(await screen.findByText(/Your first try did go through/)).toBeTruthy();
    click('Cancel');
    await waitFor(() => expect(again.hasAttribute('disabled')).toBe(false));
    fireEvent.click(again);
    send('150', 'four');
    await waitFor(() => expect(bodies(`${PATH}/corrections`)).toHaveLength(4));
    const keys = (bodies(`${PATH}/corrections`) as { requestKey: string }[]).map(
      (sent) => sent.requestKey,
    );
    expect(new Set(keys.slice(0, 3)).size).toBe(1);
    expect(keys[3]).not.toBe(keys[0]);
  });

  it('takes a new key after a correction that was answered, also when the balance is not read', async () => {
    serve({
      [`POST ${PATH}/corrections`]: ok({ corrected: true, available: '1350', request: null }),
      [`GET ${PATH}`]: refused(0, 'network'),
    });
    mount(undefined, { correcting: true });
    for (const times of [1, 2]) {
      typePoints('100');
      fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'OTHER' } });
      type('Note for the admins', 'x');
      click('Give points');
      await waitFor(() => expect(bodies(`${PATH}/corrections`)).toHaveLength(times));
      const again = await screen.findByRole('button', { name: 'Correct points…' });
      await waitFor(() => expect(again.hasAttribute('disabled')).toBe(false));
      if (times === 1) fireEvent.click(again);
    }
    const [first, second] = bodies(`${PATH}/corrections`) as { requestKey: string }[];
    expect(second?.requestKey).not.toBe(first?.requestKey);
  });

  it('says before sending that a second admin decides, and names the request', async () => {
    expect(needsSecondAdmin(500, LIMITS)).toBe(false);
    expect(needsSecondAdmin(-501, LIMITS)).toBe(true);
    serve({
      [`POST ${PATH}/corrections`]: ok({
        corrected: false,
        available: '1250',
        request: { id: id(8), number: 12 },
      }),
      [`GET ${PATH}`]: ok(viewOf()),
    });
    mount(undefined, { correcting: true });
    fireEvent.change(screen.getByLabelText('What to do'), { target: { value: 'take' } });
    typePoints('1251');
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'MISUSE' } });
    type('Note for the admins', 'Two accounts');
    click('Take points');
    expect(screen.getByText('This customer has 1,250 points to use.')).toBeTruthy();
    typePoints('600');
    expect(screen.getByText(/so a second admin decides/)).toBeTruthy();
    click('Send for approval');
    await waitFor(() => expect(toast.info).toHaveBeenCalled());
    expect(toast.info.mock.calls[0]?.[0]).toBe(
      'Request SR-12 waits for a second admin. Nothing has changed yet.',
    );
    expect(bodies(`${PATH}/corrections`)[0]).toMatchObject({ points: -600 });
  });

  it.each([
    ['loyalty.own-account', undefined, "You can't correct your own points. Ask another admin."],
    ['loyalty.correction-waiting', { number: 9 }, /Request SR-9 for this customer already waits/],
  ])('keeps the dialog and says why on %s', async (code, details, text) => {
    serve({ [`POST ${PATH}/corrections`]: refused(409, code, details) });
    mount(undefined, { correcting: true });
    typePoints('5');
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'OTHER' } });
    type('Note for the admins', 'x');
    click('Give points');
    expect(await screen.findByText(text)).toBeTruthy();
  });
});

describe('the report', () => {
  const moved = {
    given: '900',
    used: '300',
    takenBack: '20',
    ended: '0',
    correctedUp: '50',
    correctedDown: '10',
  };
  const REPORT: PointsLiability = {
    open: true,
    currency: 'AUD',
    owed: '12600',
    owedMinor: '10500',
    usable: '12000',
    held: '600',
    pending: '4000',
    pendingMinor: '3333',
    short: '-120',
    alert: { version: 2, levelMinor: '10000' },
    passed: true,
    months: [
      { month: '2026-12-01', ...moved },
      { month: '2026-11-01', ...moved, given: '700' },
    ],
    at: '2026-12-26T02:00:00Z',
  };
  const mount = (report = REPORT, publisher = true) =>
    wrapped(
      <PointsReport
        initial={report}
        publisher={publisher}
        zone="Australia/Sydney"
        csrfToken="csrf"
      />,
    );

  it('shows what is owed, what waits apart, the two months and the warning', () => {
    mount();
    const figures = within(screen.getByRole('list', { name: 'Points owed' }));
    expect(figures.getByText('$105.00')).toBeTruthy();
    expect(figures.getByText('4,000 points')).toBeTruthy();
    expect(screen.getByText(/\$105\.00 is owed to customers in points/)).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'December 2026, so far' })).toBeTruthy();
    expect(screen.getByText('700')).toBeTruthy();
    expect(screen.getByText('-120')).toBeTruthy();
  });

  it('names a price it does not have, and warns of nothing then', () => {
    mount({ ...REPORT, owedMinor: null, pendingMinor: null, passed: null });
    expect(screen.getAllByText('No price yet')).toHaveLength(2);
    expect(screen.queryByText(/is owed to customers/)).toBeNull();
  });

  it('saves the level, or none, against the version that was read', async () => {
    serve({
      'PUT loyalty/admin/liability/alert': ok({ version: 3, levelMinor: null }),
      'GET loyalty/admin/liability': ok({
        ...REPORT,
        alert: { version: 3, levelMinor: null },
        passed: null,
      }),
    });
    mount();
    type('Warn from (AUD)', '0');
    click('Save level');
    expect(screen.getByText(/Enter an amount above zero in AUD/)).toBeTruthy();
    type('Warn from (AUD)', '1000000000.01');
    click('Save level');
    expect(screen.getByText('Enter at most $1,000,000,000.00.')).toBeTruthy();
    type('Warn from (AUD)', '');
    click('Save level');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('No warning any more'));
    expect(bodies('loyalty/admin/liability/alert')).toEqual([
      { levelMinor: null, expectedVersion: 2 },
    ]);
    await waitFor(() => expect(screen.queryByText(/is owed to customers/)).toBeNull());
  });

  it('says when another admin changed the level first; a viewer only reads it', async () => {
    serve({ 'PUT loyalty/admin/liability/alert': refused(409, 'loyalty.program-changed') });
    mount();
    type('Warn from (AUD)', '250.50');
    click('Save level');
    expect(await screen.findByText(/Another admin changed the level/)).toBeTruthy();
    cleanup();
    mount(REPORT, false);
    expect(screen.queryByRole('button', { name: 'Save level' })).toBeNull();
    expect(screen.getByText('A warning shows from $100.00.')).toBeTruthy();
  });
});

describe('the pages of the program', () => {
  it('are the ones this admin may open', () => {
    wrapped(
      <PointsSections
        active="members"
        permissionKeys={['loyalty.program.view', 'loyalty.member.view']}
      />,
    );
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/points-program',
      '/points-program/members',
      '/points-program/report',
    ]);
    cleanup();
    wrapped(<PointsSections active="members" permissionKeys={['loyalty.member.view']} />);
    expect(screen.queryByRole('link')).toBeNull();
  });
});
