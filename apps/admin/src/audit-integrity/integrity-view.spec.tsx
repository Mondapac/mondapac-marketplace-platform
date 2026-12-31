// @vitest-environment jsdom
import { Toaster } from '@mondapac/ui';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { INTEGRITY_ADDRESS, isSearch } from './address.ts';
import { IntegrityView } from './integrity-view.tsx';
import { FINDING_TYPES, type CheckDetail, type CheckRow, type IntegrityStatus } from './types.ts';

const call = vi.mocked(callApi);
const id = (n: number) => `01990000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const NOW = Date.parse('2026-12-31T10:00:00Z');
const minutesAgo = (n: number) => new Date(NOW - n * 60_000).toISOString();
const BASE = 'security/admin/audit-integrity';
const VIEW = 'security.audit-integrity.view';
const RUN = 'security.audit-integrity.run';

const row = (over: Partial<CheckRow> = {}): CheckRow => ({
  id: id(1),
  kind: 'full',
  trigger: 'schedule',
  requestedBy: null,
  requestedByName: null,
  startedAt: minutesAgo(30),
  finishedAt: minutesAgo(29),
  state: 'complete',
  result: 'nothing-found',
  sealsChecked: 48_213,
  findings: 0,
  anchors: 'not-set-up',
  ...over,
});
const statusOf = (over: Partial<IntegrityStatus> = {}): IntegrityStatus => ({
  state: 'nothing-found',
  last: row(),
  lastComplete: row(),
  lastCompleteFull: row(),
  openRequest: null,
  nextRequestAt: null,
  openFindings: { s1: 0, s2: 0, s3: 0 },
  foundByCheck: false,
  overdue: false,
  sealing: { state: 'up-to-date', lastSealedAt: minutesAgo(1), waiting: 3, oldestWaitingAt: null },
  outsideCopy: { state: 'not-set-up', lastComparedAt: null },
  ...over,
});
const detail = (over: Partial<CheckDetail> = {}): CheckDetail => ({
  ...row({ result: 'problem-found', findings: 2 }),
  fromSeq: '1',
  pinnedHead: '48213',
  found: [
    {
      id: id(20),
      type: 'row-mismatch',
      severity: 's1',
      chainSeq: '4711',
      auditLogId: id(30),
      open: true,
      foundHere: true,
      firstSeenAt: minutesAgo(29),
      lastSeenAt: minutesAgo(29),
      alertId: id(40),
    },
    {
      id: id(21),
      type: 'brand-new-kind',
      severity: 's3',
      chainSeq: null,
      auditLogId: null,
      open: false,
      foundHere: false,
      firstSeenAt: minutesAgo(90),
      lastSeenAt: minutesAgo(29),
      alertId: null,
    },
  ],
  foundTotal: 120,
  ...over,
});

let fresh: IntegrityStatus | number;
let opened: unknown;
let asked: unknown;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW });
  window.matchMedia = (() => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  fresh = statusOf();
  opened = { ok: true, status: 200, body: detail() };
  asked = { ok: true, status: 202, body: {} };
  call.mockReset();
  call.mockImplementation(((method: string, path: string) => {
    const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, body });
    if (method === 'POST') return Promise.resolve(asked);
    if (path.startsWith('lists/')) return ok({ items: [], canShare: true });
    if (path === BASE)
      return typeof fresh === 'number'
        ? Promise.resolve({ ok: false, failure: { status: fresh, code: 'x' } })
        : ok(fresh);
    if (path.startsWith(`${BASE}/checks?`))
      return ok({
        items: [
          row({ result: 'problem-found', findings: 2 }),
          row({ id: id(2), kind: 'incremental', trigger: 'request', requestedByName: 'Sara' }),
        ],
        total: 2,
        page: 1,
        pageSize: 25,
        paging: 'pages',
        hasNext: false,
      });
    return Promise.resolve(opened);
  }) as never);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const ALERTS = 'security.centre.view';
const open = (status: IntegrityStatus | null = statusOf(), keys = [VIEW, RUN], search = '') => {
  window.history.replaceState(null, '', `/security/integrity${search}`);
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      <Toaster labels={{ region: messages.toast.region, close: messages.toast.close }} />
      <IntegrityView
        status={status}
        search={search}
        permissionKeys={keys}
        zone="Australia/Brisbane"
        paging="pages"
        accountId="a"
        marketId="AU"
        csrfToken="t"
      />
    </NextIntlClientProvider>,
  );
};
const listed = () =>
  call.mock.calls
    .map(([, path]) => path)
    .filter((path) => path.startsWith(`${BASE}/checks?`))
    .map((path) => new URLSearchParams(path.split('?')[1]));
const plain = (text: string | null) => (text ?? '').replace(/[\u00a0\u202f]/g, ' ');
const card = (title: string) =>
  screen.getByRole('heading', { name: title }).closest('section') as HTMLElement;
const green = (element: HTMLElement) => element.querySelector('.bg-success-bg') !== null;
const checkNow = () => screen.getByRole('button', { name: 'Check now' });
const poll = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('the state of the audit log', () => {
  it('says that the last check found nothing, with its age, and nothing more', async () => {
    const { container } = open();
    await screen.findByText('Sara');
    const last = card('Last check');
    expect(within(last).getByText('Last check found nothing')).toBeTruthy();
    expect(plain(last.textContent)).toContain('30 minutes ago');
    expect(last.textContent).toContain('48,213 records checked');
    expect(green(last)).toBe(true);
    expect(card('Copy outside the server').textContent).toContain('Not set up');
    expect(green(card('Copy outside the server'))).toBe(false);
    expect(container.textContent).not.toMatch(/intact|safe|verified/i);
  });

  it.each([
    ['findings', 'Problem found'],
    ['never', 'No full check yet'],
    ['cleared', 'Problem no longer found'],
    ['overdue', 'Check overdue'],
    ['unfinished', 'Not finished'],
  ] as const)('is never green when it is %s', async (state, words) => {
    open(statusOf({ state, lastComplete: null, lastCompleteFull: null }));
    await screen.findByText('Sara');
    expect(within(card('Last check')).getByText(words)).toBeTruthy();
    expect(green(card('Last check'))).toBe(false);
  });

  it('shows no state while the answer is not of now, and gets it back', async () => {
    open();
    await screen.findByText('Sara');
    fresh = 503;
    await poll(30_000);
    expect(screen.getByText(/Couldn’t refresh\. Showing the state as of/)).toBeTruthy();
    for (const title of ['Last check', 'Sealing', 'Copy outside the server'])
      expect(green(card(title))).toBe(false);
    expect(checkNow().getAttribute('aria-disabled')).toBe('true');
    fresh = statusOf();
    await poll(30_000);
    expect(green(card('Last check'))).toBe(true);
    expect(checkNow().getAttribute('aria-disabled')).toBeNull();
  });

  it('rings for critical findings and leads to the checks that found them', async () => {
    open(
      statusOf({
        state: 'findings',
        openFindings: { s1: 1, s2: 2, s3: 0 },
        foundByCheck: true,
        overdue: true,
      }),
      [VIEW, ALERTS],
    );
    await screen.findByText('Sara');
    expect(screen.getByText('The audit log may have been changed')).toBeTruthy();
    expect(screen.getByText(/2 findings are open\. Tell your technical team today/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the alerts' }).getAttribute('href')).toBe(
      '/security/alerts?view=open',
    );
    // The finding does not hide that nobody looks any more.
    expect(card('Last check').textContent).toContain('The last one is too old');
    fireEvent.click(screen.getByRole('button', { name: 'Show the checks with problems' }));
    await waitFor(() => expect(listed().at(-1)!.get('view')).toBe('problems'));
    expect(window.location.search).toBe('?view=problems');
  });

  it('leads to no empty list for what the sealer found itself, nor to a page of others', async () => {
    open(statusOf({ state: 'findings', openFindings: { s1: 0, s2: 1, s3: 0 } }));
    await screen.findByText('Sara');
    expect(screen.queryByRole('button', { name: 'Show the checks with problems' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Open the alerts' })).toBeNull();
  });

  it('does not call a check that died a check that runs', async () => {
    const running = (minutes: number) =>
      statusOf({ last: row({ id: id(3), state: 'running', startedAt: minutesAgo(minutes) }) });
    open(running(5));
    await screen.findByText('Sara');
    expect(screen.getByText(/A check is running\. Started:/)).toBeTruthy();
    fresh = { ...running(300), openRequest: { requestedBy: 'a', requestedAt: minutesAgo(299) } };
    await poll(30_000);
    expect(screen.queryByText(/A check is running/)).toBeNull();
    expect(screen.getByText(/A check was asked for and has not started/)).toBeTruthy();
  });

  it('keeps the page when the state cannot be read', async () => {
    open(null);
    expect(screen.getByText('The state of the audit log can’t be loaded right now.')).toBeTruthy();
    expect(await screen.findByText('Sara')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Check now' })).toBeNull();
  });
});

describe('Check now', () => {
  it('is there only for who may start a check', async () => {
    open(statusOf(), [VIEW]);
    await screen.findByText('Sara');
    expect(screen.queryByRole('button', { name: 'Check now' })).toBeNull();
  });

  it('asks once, follows the check, and reads the list again when it ended', async () => {
    open();
    await screen.findByText('Sara');
    const before = listed().length;
    fresh = statusOf({
      openRequest: { requestedBy: 'a', requestedAt: minutesAgo(0) },
      nextRequestAt: minutesAgo(-60),
    });
    fireEvent.click(checkNow());
    expect(await screen.findByText('Check asked for. It starts within a minute.')).toBeTruthy();
    expect(await screen.findByText('A check has already been asked for.')).toBeTruthy();
    expect(call.mock.calls.filter(([method]) => method === 'POST')).toEqual([
      ['POST', `${BASE}/checks`, {}, 't'],
    ]);
    fireEvent.click(checkNow());
    expect(call.mock.calls.filter(([method]) => method === 'POST')).toHaveLength(1);

    const running = row({
      id: id(3),
      state: 'running',
      result: 'running',
      startedAt: minutesAgo(0),
      finishedAt: null,
    });
    fresh = { ...fresh, last: running };
    await poll(5_000);
    expect(screen.getByText('A check is running now.')).toBeTruthy();
    expect(listed()).toHaveLength(before);

    fresh = statusOf({ last: row({ id: id(3) }), nextRequestAt: minutesAgo(-60) });
    await poll(5_000);
    expect(plain(document.body.textContent)).toContain(
      'Only one check an hour. You can ask again at 9:00 pm.',
    );
    expect(checkNow().getAttribute('aria-disabled')).toBe('true');
    await waitFor(() => expect(listed().length).toBeGreaterThan(before));
  });

  it.each([
    [403, 'You don’t have access to start a check.'],
    [500, 'The check could not be asked for. Try again.'],
  ])('says so when it is refused with %i', async (status, words) => {
    open();
    await screen.findByText('Sara');
    asked = { ok: false, failure: { status, code: 'x' } };
    fireEvent.click(checkNow());
    expect(await screen.findByText(words)).toBeTruthy();
  });

  it('says that a check that was asked for did not start', async () => {
    open(statusOf({ openRequest: { requestedBy: 'a', requestedAt: minutesAgo(9) } }));
    expect(await screen.findByText(/A check was asked for and has not started/)).toBeTruthy();
  });
});

describe('the list of checks', () => {
  it('opens with the last 30 days, newest first', async () => {
    open();
    await screen.findByText('Sara');
    const query = listed()[0]!;
    expect(query.get('from')).not.toBeNull();
    expect(query.get('sort')).toBe('started');
    expect(screen.getAllByText('Quick check').length).toBeGreaterThan(0);
  });

  it('takes a whole ID or a record number for the search, nothing else', () => {
    expect([id(1), '48213', '48,213', '#7'].map(isSearch)).toEqual([true, true, true, true]);
    expect(['', '0', 'sara', '01990000', '1.5'].map(isSearch)).toEqual(Array(5).fill(false));
  });

  it('keeps the filters in the URL and drops what is not one', () => {
    const text = `?view=unfinished&when=last-7-days&kind=full&result=not-finished&startedBy=person&copy=recent&finding=row-missing&severity=s1&check=${id(1)}`;
    const { read, write } = INTEGRITY_ADDRESS;
    expect(write(read(new URLSearchParams(text)))).toBe(text);
    expect(write(read(new URLSearchParams('view=x&kind=quick&finding=no&q=secret')))).toBe('');
  });
});

describe('one check', () => {
  it('opens from a link with its findings, each with its record and its alert', async () => {
    open(statusOf(), [VIEW, 'security.audit-log.view', 'security.centre.view'], `?check=${id(1)}`);
    const panel = within(await screen.findByRole('dialog'));
    expect(await panel.findByText('A record no longer matches its seal')).toBeTruthy();
    expect(panel.getByText('Record no. 4,711 in the chain')).toBeTruthy();
    expect(panel.getByText('No. 1 to 48,213 in the chain')).toBeTruthy();
    expect(panel.getByText('It took 60 seconds')).toBeTruthy();
    expect(panel.getByText('A finding this page does not know yet')).toBeTruthy();
    expect(panel.getByText(/^2 of 120 findings are shown/)).toBeTruthy();
    const href = (name: string) => panel.getByRole('link', { name }).getAttribute('href');
    expect(href('Show the record in Activity')).toBe(`/security/activity?entry=${id(30)}`);
    expect(href('Open the alert')).toBe(`/security/alerts/${id(40)}`);
  });

  it('links to no page the admin may not open', async () => {
    open(statusOf(), [VIEW], `?check=${id(1)}`);
    const panel = within(await screen.findByRole('dialog'));
    await panel.findByText('A record no longer matches its seal');
    expect(panel.queryAllByRole('link')).toEqual([]);
  });

  it('says of a check that did not finish that it says nothing about the rest', async () => {
    opened = {
      ok: true,
      status: 200,
      body: detail({ result: 'not-finished', state: 'incomplete', found: [], foundTotal: 0 }),
    };
    open(statusOf(), [VIEW], `?check=${id(1)}`);
    const panel = within(await screen.findByRole('dialog'));
    expect(await panel.findByText(/ended before it was through/)).toBeTruthy();
    expect(panel.queryByText('This check found nothing.')).toBeNull();
  });

  it.each([
    [404, /This check was not found/],
    [500, 'This check can’t be loaded right now.'],
  ])('says so when it cannot be read (%i)', async (status, words) => {
    opened = { ok: false, failure: { status, code: 'x' } };
    open(statusOf(), [VIEW], `?check=${id(1)}`);
    expect(await screen.findByText(words)).toBeTruthy();
  });

  it('has words for every kind of finding', () => {
    const words: Record<string, string> = messages['audit-integrity'].finding;
    expect(Object.keys(words).sort()).toEqual([...FINDING_TYPES, 'unknown'].sort());
  });
});
