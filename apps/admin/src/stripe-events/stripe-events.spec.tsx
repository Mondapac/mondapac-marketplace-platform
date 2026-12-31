// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Toaster } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const push = vi.hoisted(() => vi.fn());
const guarded = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../step-up/step-up.tsx', async (original) => ({
  ...(await original<object>()),
  useGuardedCall: () => guarded,
}));

import { callApi } from '../api/client.ts';
import { STEP_UP_CANCELLED } from '../step-up/step-up.tsx';
import { EventDetailView } from './event-detail.tsx';
import { EventsList } from './events-list.tsx';
import { cleanColumns } from './list/events-columns.ts';
import { exportParams } from './list/events-export.tsx';
import { DEFAULT_QUERY, filtersOf, type EventPage } from './list/events-list-types.ts';
import { eventSearchRoute, queryString } from './list/events-query.ts';
import { payloadOf, queryOf } from './list/events-saved.ts';
import { KINDS, OUTCOMES, STATES, type EventDetail, type EventRow } from './types.ts';

// The page Stripe events (accounting 1.5): the events that need a person, running a failed one
// again behind the step-up, and the page of one event.

const call = vi.mocked(callApi);
const BRISBANE = 'Australia/Brisbane';
const BASE = 'payments/admin/stripe-events';
const NAME = 'Card payment, evt_1AbCdEf';
const account = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;

const row = (over: Partial<EventRow> = {}): EventRow => ({
  eventId: 'evt_1AbCdEf',
  kind: 'card-payment',
  type: 'payment_intent.succeeded',
  objectId: 'pi_1AbCdEf',
  state: 'failed',
  outcome: 'failed',
  receivedAt: '2026-12-26T01:00:00.000Z',
  tries: 12,
  nextTryAt: null,
  finishedAt: '2026-12-26T04:30:00.000Z',
  runAgain: false,
  reviewedAt: null,
  actions: ['open', 'rerun'],
  ...over,
});
const detail = (over: Partial<EventDetail> = {}): EventDetail => ({
  ...row(),
  reruns: [],
  review: null,
  ...over,
});
const refused = {
  state: 'refused',
  outcome: 'rejected',
  tries: 1,
  actions: ['open', 'review'],
} as const;
const pageOf = (events: EventRow[], over: Partial<EventPage> = {}): EventPage => ({
  events,
  counts: { attention: 3, failed: 5, waiting: 1, refused: 2, rerun: 4 },
  total: events.length,
  page: 1,
  pageSize: 25,
  nextCursor: null,
  ...over,
});
const fail = (status: number, code: string) => ({
  ok: false,
  failure: { status, code, details: { fields: [] } },
});

function serve(answer: (url: string) => EventPage | 'fail') {
  call.mockImplementation((_method, path) => {
    if (!path.startsWith(`${BASE}?`)) return Promise.resolve(fail(404, 'not-found') as never);
    const result = answer(path);
    return Promise.resolve(
      (result === 'fail'
        ? fail(503, 'access.unavailable')
        : { ok: true, status: 200, body: result }) as never,
    );
  });
}
const listUrls = () =>
  call.mock.calls.map((entry) => entry[1]).filter((url) => url.startsWith(`${BASE}?`));
const lastParams = () => Object.fromEntries(new URL(`http://x/${listUrls().at(-1)!}`).searchParams);

const shell = (body: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {body}
      <Toaster labels={{ region: messages.toast.region, close: messages.toast.close }} />
    </NextIntlClientProvider>,
  );
const mount = (paging: 'pages' | 'prev-next' = 'pages') =>
  shell(
    <EventsList
      paging={paging}
      accountId="acc-1"
      marketId="AU"
      zone={BRISBANE}
      csrfToken="csrf-1"
    />,
  );
const shown = () => screen.findByRole('link', { name: 'Card payment' });
const search = (text: string) => {
  const box = screen.getByRole('searchbox', { name: 'Search' });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: 'Enter' });
};

beforeEach(() => {
  vi.resetAllMocks();
  window.localStorage.clear();
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('Stripe events: the list', () => {
  it('opens on what needs attention, newest first, with counts, the row and its menu', async () => {
    serve(() => pageOf([row()], { total: 143 }));
    mount();
    expect((await shown()).getAttribute('href')).toBe('/stripe-events/evt_1AbCdEf');
    expect(lastParams()).toEqual({
      view: 'attention',
      sort: 'received',
      direction: 'desc',
      page: '1',
      pageSize: '25',
    });
    expect(
      screen.getByRole('button', { name: 'Needs attention (3)' }).getAttribute('aria-pressed'),
    ).toBe('true');
    const table = screen.getByRole('table', { name: 'Stripe events' });
    expect(within(table).getByText('evt_1AbCdEf')).toBeTruthy();
    expect(within(table).getByText('pi_1AbCdEf')).toBeTruthy();
    expect(within(table).getByText('Failed')).toBeTruthy();
    expect(screen.getByText('1–1 of 143 events')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: `Actions for ${NAME}` }));
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Open event', 'Run again…']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Open event' }));
    expect(push).toHaveBeenCalledWith('/stripe-events/evt_1AbCdEf');
    fireEvent.click(screen.getByRole('button', { name: 'Refused (2)' }));
    await waitFor(() => expect(lastParams()['view']).toBe('refused'));
  });

  it('offers Run again only when the API names it', async () => {
    serve(() => pageOf([row({ actions: ['open'] })]));
    mount();
    await shown();
    fireEvent.click(screen.getByRole('button', { name: `Actions for ${NAME}` }));
    expect(within(await screen.findByRole('menu')).getAllByRole('menuitem')).toHaveLength(1);
  });

  it('filters by what the event is about', async () => {
    serve(() => pageOf([row()]));
    mount();
    await shown();
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(panel).getByLabelText('Field'), { target: { value: 'kind' } });
    fireEvent.change(within(panel).getByLabelText('Value'), { target: { value: 'dispute' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(lastParams()['kind']).toBe('dispute'));
    expect(screen.getByText('1 event matches')).toBeTruthy();
  });

  it('searches by a full Stripe ID only, and links to an event that no view lists', async () => {
    serve((url) => (url.includes('q=') ? pageOf([], { total: 0 }) : pageOf([row()])));
    mount();
    await shown();
    const asked = listUrls().length;
    search('cedar lane');
    expect(
      await screen.findByText('Enter a full Stripe ID, such as evt_1Abc or pi_1Abc.'),
    ).toBeTruthy();
    expect(listUrls()).toHaveLength(asked);
    search(' evt_1Done ');
    await waitFor(() => expect(lastParams()['q']).toBe('evt_1Done'));
    expect(
      (await screen.findByRole('link', { name: 'Open this event' })).getAttribute('href'),
    ).toBe('/stripe-events/evt_1Done');
  });

  it('sends only the cursor with Previous and next', async () => {
    serve((url) =>
      url.includes('cursor=c1')
        ? pageOf([row({ eventId: 'evt_2' })], { total: null, page: null })
        : pageOf([row()], { total: null, page: null, nextCursor: 'c1' }),
    );
    mount('prev-next');
    await shown();
    expect(lastParams()).toEqual({ view: 'attention', limit: '25' });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() =>
      expect(lastParams()).toEqual({ view: 'attention', limit: '25', cursor: 'c1' }),
    );
  });

  it('says a failed read is no empty list, and names an empty view', async () => {
    serve(() => 'fail');
    mount();
    expect(await screen.findByText('The events could not be loaded.')).toBeTruthy();
    expect(screen.queryByText('No event needs attention')).toBeNull();
    cleanup();
    serve(() => pageOf([], { total: 0 }));
    mount();
    expect(await screen.findByText('No event needs attention')).toBeTruthy();
  });

  it('has words for every kind, state and outcome', () => {
    const words = messages['stripe-events'];
    for (const kind of KINDS) expect(words.kind[kind]).toBeTruthy();
    for (const state of STATES) expect(words.state[state]).toBeTruthy();
    for (const outcome of OUTCOMES) expect(words.outcome[outcome]).toBeTruthy();
  });
});

describe('Stripe events: running one again', () => {
  async function ask(over: Partial<EventRow> = {}) {
    serve(() => pageOf([row(over)]));
    mount();
    const menuButton = await screen.findByRole('button', { name: /^Actions for/ });
    fireEvent.click(menuButton);
    fireEvent.click(
      within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Run again…' }),
    );
    return screen.findByRole('dialog', { name: 'Run this event again?' });
  }
  const send = (dialog: HTMLElement) =>
    fireEvent.click(within(dialog).getByRole('button', { name: 'Run again' }));

  it('asks once, sends it behind the step-up and reads the list again', async () => {
    guarded.mockResolvedValue({ ok: true, status: 200, body: {} });
    const dialog = await ask();
    expect(within(dialog).getByText('evt_1AbCdEf', { exact: false })).toBeTruthy();
    expect(
      within(dialog).getByText(/give all of the money back in the Stripe Dashboard/),
    ).toBeTruthy();
    const before = listUrls().length;
    send(dialog);
    send(dialog);
    expect(await screen.findByText(/The event is back in the queue/)).toBeTruthy();
    expect(guarded).toHaveBeenCalledTimes(1);
    expect(guarded).toHaveBeenCalledWith('POST', `${BASE}/evt_1AbCdEf/rerun`, {}, 'csrf-1');
    await waitFor(() => expect(listUrls().length).toBeGreaterThan(before));
  });

  it('warns that a payout account event can start the waiting time once more', async () => {
    const dialog = await ask({ kind: 'payout-account', type: 'account.updated' });
    expect(within(dialog).getByText(/can start the waiting time once more/)).toBeTruthy();
    expect(within(dialog).queryByText(/Stripe Dashboard/)).toBeNull();
  });

  it('stays as it was when the code is cancelled', async () => {
    guarded.mockResolvedValue(fail(403, STEP_UP_CANCELLED));
    const dialog = await ask();
    send(dialog);
    await waitFor(() => expect(guarded).toHaveBeenCalled());
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Run again' })).toBeTruthy();
  });

  it.each([
    [409, 'payments.stripe-event.not-failed', 'no longer failed', false],
    [404, 'payments.stripe-event.not-found', 'no longer exists', false],
    [409, 'payments.stripe-event.not-ours', 'does not belong to an order of this market', false],
    [503, 'payments.stripe-unavailable', 'Stripe did not answer', true],
    [503, 'access.unavailable', 'could not be run again', true],
  ])('says why it was refused: %s %s', async (status, code, words, again) => {
    guarded.mockResolvedValue(fail(status, code));
    const dialog = await ask();
    send(dialog);
    expect(await within(dialog).findByText(new RegExp(words))).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Run again' }) !== null).toBe(again);
  });
});

describe('Stripe events: one event', () => {
  const show = (initial: EventDetail) =>
    shell(
      <EventDetailView
        initial={initial}
        zone={BRISBANE}
        accountId={account(90)}
        csrfToken="csrf-1"
      />,
    );

  it('shows how far it got and who ran it again', () => {
    show(
      detail({
        state: 'waiting',
        outcome: null,
        finishedAt: null,
        nextTryAt: '2026-12-27T02:00:00.000Z',
        tries: 1,
        runAgain: true,
        actions: ['open'],
        reruns: [
          {
            requestedAt: '2026-12-27T01:00:00.000Z',
            requestedBy: account(90),
            requestedByName: 'A',
          },
          {
            requestedAt: '2026-12-26T09:00:00.000Z',
            requestedBy: account(91),
            requestedByName: 'Dana',
          },
          {
            requestedAt: '2026-12-26T08:00:00.000Z',
            requestedBy: account(92),
            requestedByName: null,
          },
        ],
      }),
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Card payment' })).toBeTruthy();
    expect(screen.getByText('Waiting')).toBeTruthy();
    expect(screen.getByText('Next try')).toBeTruthy();
    expect(screen.queryByText('Result')).toBeNull();
    expect(screen.getByText('You')).toBeTruthy();
    expect(screen.getByText('Dana')).toBeTruthy();
    expect(screen.getByText('Another admin (00000092)')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Run again' })).toBeNull();
  });

  it('reads the event again once it is back in the queue', async () => {
    guarded.mockResolvedValue({ ok: true, status: 200, body: {} });
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: detail({ state: 'waiting', outcome: null, finishedAt: null, actions: ['open'] }),
    } as never);
    show(detail());
    expect(screen.getByText('We gave up after the last try')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Run again' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Run again' }));
    expect(await screen.findByText('Waiting')).toBeTruthy();
    expect(call).toHaveBeenCalledWith('GET', `${BASE}/evt_1AbCdEf`);
    expect(screen.queryByRole('button', { name: 'Run again' })).toBeNull();
  });

  it('offers nothing more while the page could not refresh after a rerun', async () => {
    guarded.mockResolvedValue({ ok: true, status: 200, body: {} });
    call.mockResolvedValue({ ok: false, failure: { status: 503, code: 'x' } } as never);
    show(detail());
    fireEvent.click(screen.getByRole('button', { name: 'Run again' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Run again' }));
    expect(await screen.findByText(/this page could not refresh/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Run again' })).toBeNull();
    expect(document.activeElement?.tagName).toBe('H1');
  });
});

describe('Stripe events: a refused card payment', () => {
  async function ask() {
    serve(() => pageOf([row(refused)]));
    mount();
    await shown();
    fireEvent.click(screen.getByRole('button', { name: new RegExp(NAME) }));
    const menu = within(await screen.findByRole('menu'));
    expect(menu.queryByRole('menuitem', { name: 'Run again…' })).toBeNull();
    fireEvent.click(menu.getByRole('menuitem', { name: 'Mark as reviewed…' }));
    return screen.findByRole('dialog', { name: 'Mark this payment as reviewed?' });
  }
  const noteOf = (dialog: HTMLElement) =>
    within(dialog).getByRole<HTMLTextAreaElement>('textbox', { name: 'What did you find and do?' });
  const send = (dialog: HTMLElement, note?: string) => {
    if (note !== undefined) fireEvent.change(noteOf(dialog), { target: { value: note } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark as reviewed' }));
  };

  it('sends the note once and reads the list again', async () => {
    const dialog = await ask();
    expect(within(dialog).getByText(/This button moves no money/)).toBeTruthy();
    const before = listUrls().length;
    let done: (value: unknown) => void = () => undefined;
    call.mockImplementationOnce(() => new Promise((resolve) => (done = resolve as typeof done)));
    send(dialog, '  Refunded in Stripe. ');
    send(dialog);
    done({ ok: true, status: 200, body: {} });
    expect(await screen.findByText('Marked as reviewed')).toBeTruthy();
    const posts = call.mock.calls.filter(([method]) => method === 'POST');
    expect(posts).toEqual([
      ['POST', `${BASE}/evt_1AbCdEf/review`, { note: 'Refunded in Stripe.' }, 'csrf-1'],
    ]);
    expect(guarded).not.toHaveBeenCalled();
    await waitFor(() => expect(listUrls().length).toBeGreaterThan(before));
  });

  it.each([
    ['   ', 'Write a short note.'],
    ['x'.repeat(501), 'Use 500 characters or fewer.'],
  ])('sends nothing without a fitting note', async (note, words) => {
    const dialog = await ask();
    send(dialog, note);
    expect(within(dialog).getByText(words)).toBeTruthy();
    expect(document.activeElement).toBe(noteOf(dialog));
    expect(call.mock.calls.some(([method]) => method === 'POST')).toBe(false);
  });

  it.each([
    [409, 'payments.stripe-event.already-reviewed', 'already reviewed', false],
    [409, 'payments.stripe-event.not-reviewable', 'Only a refused card payment', false],
    [404, 'payments.stripe-event.not-found', 'no longer exists', false],
    [403, 'access.denied', 'do not have access', false],
    [422, 'validation.failed', 'characters that can', true],
    [503, 'access.unavailable', 'could not be marked as reviewed', true],
  ])('says why it was refused: %s %s', async (status, code, words, again) => {
    const dialog = await ask();
    call.mockResolvedValueOnce(fail(status, code) as never);
    send(dialog, 'Refunded in Stripe.');
    expect(await within(dialog).findByText(new RegExp(words))).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Mark as reviewed' }) !== null).toBe(again);
    if (again) expect(noteOf(dialog).value).toBe('Refunded in Stripe.');
  });

  it('says that a card number is refused', async () => {
    const dialog = await ask();
    call.mockResolvedValueOnce({
      ok: false,
      failure: {
        status: 422,
        code: 'validation.failed',
        details: { fields: [{ path: 'note', code: 'card-number' }] },
      },
    } as never);
    send(dialog, '4242 4242 4242 4242');
    expect(await within(dialog).findByText(/looks like a card number/)).toBeTruthy();
  });

  it('keeps the note when the dialog is closed and opened again, and focuses Done at the end', async () => {
    const dialog = await ask();
    fireEvent.change(noteOf(dialog), { target: { value: 'Refunded' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(NAME) }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Mark as reviewed…' }));
    const again = await screen.findByRole('dialog');
    expect(noteOf(again).value).toBe('Refunded');
    call.mockResolvedValueOnce(fail(409, 'payments.stripe-event.already-reviewed') as never);
    send(again);
    const done = await within(again).findByRole('button', { name: 'Done' });
    expect(document.activeElement).toBe(done);
  });

  it('says in the list which one was reviewed', async () => {
    serve(() =>
      pageOf([
        row(refused),
        row({ ...refused, eventId: 'evt_2', reviewedAt: '2026-12-27T01:00:00.000Z' }),
      ]),
    );
    mount();
    await screen.findAllByRole('link', { name: 'Card payment' });
    const [, first, second] = screen.getAllByRole('row');
    expect(first!.textContent).not.toContain('Reviewed');
    expect(second!.textContent).toContain('Reviewed');
  });

  it('shows on its own page who reviewed it, when and with which note', async () => {
    const review = {
      reviewedAt: '2026-12-27T01:00:00.000Z',
      reviewedBy: account(91),
      reviewedByName: 'Dana',
      note: 'Refunded in Stripe.',
    };
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: detail({
        ...refused,
        actions: ['open'],
        reviewedAt: review.reviewedAt,
        review,
      }),
    } as never);
    shell(
      <EventDetailView
        initial={detail(refused)}
        zone={BRISBANE}
        accountId={account(90)}
        csrfToken="csrf-1"
      />,
    );
    expect(screen.queryByRole('button', { name: 'Run again' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mark as reviewed' }));
    send(await screen.findByRole('dialog'), 'Refunded in Stripe.');
    expect(await screen.findByRole('heading', { name: 'Reviewed' })).toBeTruthy();
    expect(screen.getByText('Dana')).toBeTruthy();
    expect(screen.getByText('Refunded in Stripe.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark as reviewed' })).toBeNull();
  });
});

describe('Stripe events: queries, saved filters and export', () => {
  it('takes a full Stripe ID in its own case and nothing else', () => {
    expect(eventSearchRoute(' ')).toEqual({ kind: 'none' });
    expect(eventSearchRoute(' pi_1AbC ')).toEqual({ kind: 'id', value: 'pi_1AbC' });
    for (const text of ['x', 'evt_', 're_1AbC', 'evt_1 evt_2']) {
      expect(eventSearchRoute(text)).toEqual({ kind: 'not-an-id' });
    }
  });

  it('builds the query with every filter, days on the clock of the zone', () => {
    const now = new Date('2026-12-26T20:30:00.000Z');
    expect(
      Object.fromEntries(
        new URLSearchParams(
          queryString(
            { ...DEFAULT_QUERY, view: 'failed', filters: { kind: 'dispute', received: 'today' } },
            { paging: 'pages', zone: BRISBANE, now },
          ),
        ),
      ),
    ).toEqual({
      view: 'failed',
      kind: 'dispute',
      from: '2026-12-26T14:00:00.000Z',
      to: '2026-12-27T14:00:00.000Z',
      sort: 'received',
      direction: 'desc',
      page: '1',
      pageSize: '25',
    });
    expect(filtersOf({ kind: 'nope', received: 'today' })).toEqual({ received: 'today' });
    expect(cleanColumns(['nope', 'type'])).toEqual(['type']);
  });

  it('saves the view, the filters and another sort, and reads them back', () => {
    const query = {
      ...DEFAULT_QUERY,
      view: 'rerun' as const,
      q: 'evt_1',
      filters: { kind: 'transfer' as const },
      direction: 'asc' as const,
    };
    const saved = payloadOf(query, 'pages');
    expect(saved).toEqual({
      v: 1,
      view: 'rerun',
      filters: { kind: 'transfer' },
      sort: 'received',
      direction: 'asc',
    });
    expect(queryOf(saved)).toEqual({ ...query, q: '' });
  });

  it('exports ticked rows by id alone, and all matching by the selector', () => {
    const input = {
      query: { ...DEFAULT_QUERY, q: 'pi_1AbC' },
      paging: 'pages' as const,
      zone: BRISBANE,
      format: 'csv',
      columns: ['type' as const],
    };
    expect(
      exportParams({ ...input, selection: { ids: ['evt_1'], allMatching: false, total: 9 } }),
    ).toBe('ids=evt_1&format=csv&columns=type');
    expect(
      Object.fromEntries(
        new URLSearchParams(
          exportParams({ ...input, selection: { ids: [], allMatching: true, total: 9 } }),
        ),
      ),
    ).toEqual({
      view: 'attention',
      q: 'pi_1AbC',
      sort: 'received',
      direction: 'desc',
      format: 'csv',
      columns: 'type',
    });
  });
});
