// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { expectToast } from '../../../test/toast-spy.ts';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
const { inner, guarded } = vi.hoisted(() => ({
  inner: vi.fn<(method: string, path: string, ...rest: unknown[]) => Promise<unknown>>(),
  guarded: vi.fn<(method: string, path: string, ...rest: unknown[]) => Promise<unknown>>(),
}));
vi.mock('../../api/client.ts', () => ({
  callApi: (method: string, path: string, ...rest: unknown[]) =>
    path.startsWith('lists/admin/saved-filters')
      ? Promise.resolve({ ok: true, status: 200, body: { items: [], canShare: false } })
      : inner(method, path, ...rest),
}));
// The step-up dialog is the shell's: here the guarded call is watched on its own.
vi.mock('../../step-up/step-up.tsx', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useGuardedCall: () => guarded,
}));

import type { ApiResult } from '../../api/client.ts';
import { STEP_UP_CANCELLED } from '../../step-up/step-up.tsx';
import { ActivityRequestsList } from './requests-list.tsx';
import { DECISION_ERRORS, type ActivityName, type ActivityRequestRow } from './types.ts';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const BUTCHER = id(31);
const BAKERY = id(32);
const GROCERY = id(33);

/** Two Markets: a test that only passes for AU is a bug. */
const MARKETS = [
  {
    name: 'AU',
    zone: 'Australia/Brisbane',
    butcher: 'Butcher',
    bakery: 'Bakery',
    grocery: 'Grocery',
  },
  { name: 'ZZ', zone: 'Asia/Tokyo', butcher: '肉屋', bakery: 'パン屋', grocery: '食料品店' },
] as const;
type Market = (typeof MARKETS)[number];

const names = (m: Market): ActivityName[] => [
  { id: BUTCHER, name: m.butcher },
  { id: BAKERY, name: m.bakery },
  { id: GROCERY, name: m.grocery },
];

const row = (over: Partial<ActivityRequestRow> = {}): ActivityRequestRow => ({
  id: id(1),
  version: 4,
  status: 'open',
  sellerId: id(9),
  storeName: '<b>Halal</b> Corner',
  before: { mainActivityId: GROCERY, extraActivityIds: [] },
  requested: { mainActivityId: BUTCHER, extraActivityIds: [GROCERY] },
  current: { mainActivityId: GROCERY, extraActivityIds: [BAKERY] },
  added: [BUTCHER],
  removed: [],
  mainChanged: true,
  note: 'We opened a butcher counter.',
  requestedAt: '2026-12-18T23:00:00.000Z',
  decidedAt: null,
  decidedBy: null,
  reason: null,
  actions: ['approve', 'turn-down'],
  ...over,
});

const ok = <T,>(body: T): ApiResult<T> => ({ ok: true, status: 200, body });
const fail = (status: number, code: string, details?: object): ApiResult<never> => ({
  ok: false,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
const COUNTS = { open: 1, approved: 3, 'turned-down': 1, withdrawn: 0, all: 5 };
const page = (items: ActivityRequestRow[]) =>
  ok({
    items,
    total: items.length,
    page: 1,
    pageSize: 25,
    paging: 'pages',
    hasNext: false,
    counts: COUNTS,
  });

/** Answers the list (the first `rows`, then `after` once a decision was made) and its counts. */
function serve(rows: ActivityRequestRow[], after: ActivityRequestRow[] = rows) {
  let decided = false;
  inner.mockImplementation((_method, path) =>
    Promise.resolve(
      path.startsWith('sellers/admin/activity-requests?')
        ? page(decided ? after : rows)
        : fail(404, 'not-found'),
    ),
  );
  return () => {
    decided = true;
  };
}
const listCalls = () =>
  inner.mock.calls
    .map(([, path]) => String(path))
    .filter(
      (path) =>
        path.startsWith('sellers/admin/activity-requests?') && !path.includes('pageSize=1&'),
    );

function mount(
  m: Market,
  options: { canDecide?: boolean; activities?: ActivityName[] | null } = {},
) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <ActivityRequestsList
        activities={options.activities === undefined ? names(m) : options.activities}
        canDecide={options.canDecide ?? true}
        paging="pages"
        accountId={id(99)}
        marketId={m.name}
        zone={m.zone}
        csrfToken="csrf-1"
      />
    </NextIntlClientProvider>,
  );
}

async function menuItem(name: string) {
  fireEvent.click(await screen.findByRole('button', { name: 'Actions for <b>Halal</b> Corner' }));
  return screen.findByRole('menuitem', { name });
}

afterEach(() => cleanup());

describe('refusal messages', () => {
  it('has a message for every mapped refusal and for an inactive activity', () => {
    const error = messages['business-activities'].requests.error as Record<string, string>;
    for (const [code, { key }] of Object.entries(DECISION_ERRORS))
      expect(error[key], code).toBeTruthy();
    expect(error['not-active']).toBeTruthy();
  });
});

describe.each(MARKETS)('activity change requests queue ($name)', (m) => {
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute('open');
    };
    inner.mockReset();
    guarded.mockReset();
  });

  it('reads the open view oldest first and names the change by the Market activities', async () => {
    serve([row()]);
    mount(m);
    expect(await screen.findByText(`Main activity: ${m.grocery} to ${m.butcher}`)).toBeTruthy();
    expect(screen.getByText(`Adds: ${m.butcher}`)).toBeTruthy();
    expect(screen.getByText(`${m.grocery} (main), ${m.bakery}`)).toBeTruthy();
    // The store name and the note are plain text.
    expect(screen.getByText('<b>Halal</b> Corner')).toBeTruthy();
    expect(document.querySelector('td b, li b')).toBeNull();
    const first = new URLSearchParams(listCalls()[0]?.split('?')[1]);
    expect(first.get('sort')).toBe('requested');
    expect(first.get('direction')).toBe('asc');
    expect(first.has('view')).toBe(false);
    // The views carry the Market's counts.
    expect(await screen.findByRole('button', { name: /Approved \(3\)/ })).toBeTruthy();
  });

  it('says Unknown activity for an id the Market list does not name, and None for no activity', async () => {
    serve([row({ before: { mainActivityId: null, extraActivityIds: [] }, added: [id(77)] })]);
    mount(m);
    expect(await screen.findByText(`Main activity: None to ${m.butcher}`)).toBeTruthy();
    expect(screen.getByText('Adds: Unknown activity')).toBeTruthy();
  });

  it('asks the API for another view by its id', async () => {
    serve([row()]);
    mount(m);
    await screen.findByText(`Adds: ${m.butcher}`);
    fireEvent.click(screen.getByRole('button', { name: /^Turned down/ }));
    await waitFor(() => expect(listCalls().at(-1)).toContain('view=turned-down'));
  });

  it('offers no decision to an admin without the manage key', async () => {
    serve([row()]);
    mount(m, { canDecide: false });
    await screen.findByText(`Adds: ${m.butcher}`);
    expect(screen.queryByRole('button', { name: 'Actions for <b>Halal</b> Corner' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Approve…' })).toBeNull();
  });

  it('approves through the guarded call with the version seen and an optional note', async () => {
    const decide = serve([row()], []);
    mount(m);
    fireEvent.click(await menuItem('Approve…'));
    const dialog = await screen.findByRole('dialog', { name: 'Approve activity change' });
    expect(dialog.textContent).toContain('<b>Halal</b> Corner');
    expect(dialog.textContent).toContain(`Adds: ${m.butcher}`);
    expect(dialog.textContent).toContain('We opened a butcher counter.');
    guarded.mockImplementation(() => {
      decide();
      return Promise.resolve(ok({ id: id(1), status: 'approved', version: 5, changed: true }));
    });
    fireEvent.change(screen.getByLabelText('Note (optional)'), { target: { value: '  ok  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Approve change' }));
    await expectToast('Change approved. The seller will get an email.');
    const [method, path, body, csrf] = guarded.mock.calls[0] ?? [];
    expect(method).toBe('POST');
    expect(path).toBe(`sellers/admin/activity-requests/${id(1)}/approve`);
    expect(body).toEqual({ version: 4, reason: 'ok' });
    expect(csrf).toBe('csrf-1');
    await waitFor(() => expect(screen.getByText('No change requests here.')).toBeTruthy());
  });

  it('keeps the dialog as it was when the two-step code is cancelled', async () => {
    serve([row()]);
    mount(m);
    fireEvent.click(await menuItem('Approve…'));
    await screen.findByRole('dialog', { name: 'Approve activity change' });
    guarded.mockResolvedValue({ ok: false, failure: { status: 0, code: STEP_UP_CANCELLED } });
    fireEvent.click(screen.getByRole('button', { name: 'Approve change' }));
    await waitFor(() => expect(guarded).toHaveBeenCalledTimes(1));
    const dialog = screen.getByRole('dialog', { name: 'Approve activity change' });
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it('tells an inactive requested activity in the dialog', async () => {
    serve([row()]);
    mount(m);
    fireEvent.click(await menuItem('Approve…'));
    guarded.mockResolvedValue(
      fail(400, 'validation.failed', { fields: [{ path: 'mainActivityId', code: 'not-active' }] }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Approve change' }));
    const dialog = screen.getByRole('dialog', { name: 'Approve activity change' });
    await waitFor(() =>
      expect(dialog.textContent).toContain('One of the requested activities is no longer active.'),
    );
  });

  it('needs a reason to turn down, and sends it trimmed', async () => {
    const decide = serve([row()], []);
    mount(m);
    fireEvent.click(await menuItem('Turn down…'));
    const confirm = await screen.findByRole<HTMLButtonElement>('button', {
      name: 'Turn down request',
    });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Reason for the seller'), {
      target: { value: '  Please send your butcher licence first.  ' },
    });
    expect(confirm.disabled).toBe(false);
    guarded.mockImplementation(() => {
      decide();
      return Promise.resolve(ok({ id: id(1), status: 'turned-down', version: 5, changed: false }));
    });
    fireEvent.click(confirm);
    await expectToast('Request turned down. The seller will get an email.');
    expect(guarded.mock.calls[0]?.[1]).toBe(`sellers/admin/activity-requests/${id(1)}/turn-down`);
    expect(guarded.mock.calls[0]?.[2]).toEqual({
      version: 4,
      reason: 'Please send your butcher licence first.',
    });
  });

  it('closes a request that went stale and reads the list again', async () => {
    serve([row()]);
    mount(m);
    fireEvent.click(await menuItem('Turn down…'));
    fireEvent.change(await screen.findByLabelText('Reason for the seller'), {
      target: { value: 'No' },
    });
    guarded.mockResolvedValue(fail(409, 'activity-request.not-open'));
    const before = listCalls().length;
    fireEvent.click(screen.getByRole('button', { name: 'Turn down request' }));
    await expectToast(/decided, withdrawn or changed meanwhile/, 'error');
    await waitFor(() => expect(listCalls().length).toBeGreaterThan(before));
    expect(screen.queryByRole('dialog', { name: 'Turn down activity change' })).toBeNull();
  });

  it('turns down the ticked requests with one reason through the guarded call, and tells skipped rows', async () => {
    const decide = serve([row()], []);
    mount(m);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select <b>Halal</b> Corner' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Turn down ticked…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Turn down 1 activity change?' });
    const confirm = within(dialog).getByRole<HTMLButtonElement>('button', {
      name: 'Turn down 1 request',
    });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Reason for the seller'), {
      target: { value: 'Licence missing' },
    });
    guarded.mockImplementation(() => {
      decide();
      return Promise.resolve(
        ok({
          action: 'turn-down',
          results: [{ id: id(1), outcome: 'skipped', reason: 'conflict.stale' }],
          counts: { done: 0, skipped: 1, failed: 0 },
        }),
      );
    });
    fireEvent.click(confirm);
    expect(await screen.findByText('1 request changed meanwhile.')).toBeTruthy();
    expect(guarded.mock.calls[0]?.[1]).toBe('sellers/admin/activity-requests/bulk');
    expect(guarded.mock.calls[0]?.[2]).toEqual({
      action: 'turn-down',
      items: [{ id: id(1), version: 4 }],
      reason: 'Licence missing',
    });
  });

  it('exports the list from the Bulk action menu, in the list order', async () => {
    serve([row()]);
    mount(m);
    await screen.findByText(`Adds: ${m.butcher}`);
    const fetched: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        fetched.push(url);
        return Promise.resolve(new Response('a,b', { status: 200 }));
      }),
    );
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select <b>Halal</b> Corner' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /^Export/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Export change requests' });
    fireEvent.click(within(dialog).getByRole('radio', { name: /^CSV/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(fetched.length).toBe(1));
    expect(fetched[0]).toMatch(/^\/api\/sellers\/admin\/activity-requests\/export\?/);
    const query = new URLSearchParams(fetched[0]?.split('?')[1]);
    expect(query.get('format')).toBe('csv');
    expect(query.get('sort')).toBe('requested');
    expect(query.has('page')).toBe(false);
    vi.unstubAllGlobals();
  });
});
