// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { BusinessActivitiesCard } from './business-activities-card.tsx';
import {
  changeOf,
  lastDecided,
  requestProblemOf,
  sameSet,
  type ActivityRequest,
  type ActivityRequests,
  type BusinessActivitiesCardData,
} from './business-activities.ts';

// The Store profile's Business activities card (business activities v2 phase 3): what the store
// carries with the departments, "Request a change…", the open request and its withdrawal, and the
// latest decision. The API is a double.

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" timeZone="Australia/Brisbane" messages={messages}>
    {node}
  </NextIntlClientProvider>
);

const BUTCHER = '0190a000-0000-7000-8000-0000000000b1';
const BAKERY = '0190a000-0000-7000-8000-0000000000b2';
const GROCERY = '0190a000-0000-7000-8000-0000000000b3';
const RETIRED = '0190a000-0000-7000-8000-0000000000b9';
const REQUEST = '0190a000-0000-7000-8000-0000000000c1';

const catalogue = {
  defaultLocale: 'en-AU',
  items: [
    { id: BUTCHER, code: 'butcher', names: { 'en-AU': 'Butcher' }, departments: ['Meat'] },
    { id: BAKERY, code: 'bakery', names: { 'en-AU': 'Bakery' }, departments: [] },
    { id: GROCERY, code: 'grocery', names: { 'en-AU': 'Grocery' }, departments: null },
  ],
};

const request = (over: Partial<ActivityRequest> = {}): ActivityRequest => ({
  id: REQUEST,
  version: 1,
  status: 'open',
  before: { mainActivityId: BUTCHER, extraActivityIds: [BAKERY] },
  requested: { mainActivityId: BUTCHER, extraActivityIds: [] },
  note: '',
  requestedAt: '2026-12-18T23:00:00Z',
  decidedAt: null,
  reason: null,
  ...over,
});

const data = (over: Partial<ActivityRequests> = {}): BusinessActivitiesCardData => ({
  requests: {
    assigned: { mainActivityId: BUTCHER, extraActivityIds: [BAKERY] },
    open: null,
    latest: [],
    ...over,
  },
  catalogue,
});

const mount = (initial = data(), openOnLoad = false) =>
  render(
    wrap(
      <BusinessActivitiesCard
        data={initial}
        locale="en-AU"
        csrfToken="csrf"
        openOnLoad={openOnLoad}
      />,
    ),
  );

beforeEach(() => {
  call.mockReset();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('BusinessActivitiesCard', () => {
  it('lists the main activity first, then the others, each with its departments', () => {
    mount(
      data({ assigned: { mainActivityId: BUTCHER, extraActivityIds: [BAKERY, GROCERY, RETIRED] } }),
    );

    const rows = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      'ButcherMainDepartments: Meat',
      'BakeryNo departments yet',
      'GroceryDepartments could not be loaded',
      'An activity that is no longer offeredDepartments could not be loaded',
    ]);
    expect(screen.getByRole('button', { name: 'Request a change…' })).toBeTruthy();
  });

  it('says so when the shop has no activity yet', () => {
    mount(data({ assigned: { mainActivityId: null, extraActivityIds: [] } }));

    expect(screen.getByText(/Your shop has no business activity yet/)).toBeTruthy();
  });

  it('sends a request with the note, then shows it as waiting with Withdraw request', async () => {
    const sent = request({ note: 'We stopped baking.' });
    call.mockResolvedValueOnce({ ok: true, status: 201, body: sent });
    mount();

    fireEvent.click(screen.getByRole('button', { name: 'Request a change…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Request a change' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove Bakery' }));
    fireEvent.change(within(dialog).getByRole('textbox', { name: /Note for our team/ }), {
      target: { value: '  We stopped baking. ' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send request' }));

    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'sellers/own-activity-requests',
        { mainActivityId: BUTCHER, extraActivityIds: [], note: 'We stopped baking.' },
        'csrf',
      ),
    );
    expect(await screen.findByText(/Request sent/)).toBeTruthy();
    expect(screen.getByText(/Change requested on/)).toBeTruthy();
    expect(screen.getByText('Remove Bakery')).toBeTruthy();
    expect(screen.getByText('Your note: We stopped baking.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Request a change…' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Withdraw request' })).toBeTruthy();
  });

  it('refuses an unchanged request without calling the API', async () => {
    mount(data(), true);

    const dialog = await screen.findByRole('dialog', { name: 'Request a change' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send request' }));

    expect(await within(dialog).findByText(/This is what your shop has now/)).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('shows the API refusal in the dialog', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'activity-request.open-exists' },
    });
    mount(data(), true);

    const dialog = await screen.findByRole('dialog', { name: 'Request a change' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove Bakery' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send request' }));

    expect(await within(dialog).findByText(/You already have a request waiting/)).toBeTruthy();
  });

  it('does not open the dialog on load while a request is waiting', () => {
    const open = request();
    mount(data({ open, latest: [open] }), true);

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('withdraws the open request at the version it read', async () => {
    const open = request({ version: 3 });
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: request({ version: 4, status: 'withdrawn', decidedAt: '2026-12-19T01:00:00Z' }),
    });
    mount(data({ open, latest: [open] }));

    fireEvent.click(screen.getByRole('button', { name: 'Withdraw request' }));

    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `sellers/own-activity-requests/${REQUEST}/withdraw`,
        { version: 3 },
        'csrf',
      ),
    );
    expect(await screen.findByText(/Request withdrawn/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Request a change…' })).toBeTruthy();
  });

  it('reads the requests again when the withdrawal finds it decided meanwhile', async () => {
    const open = request({ version: 3 });
    const decided = request({
      version: 4,
      status: 'approved',
      decidedAt: '2026-12-19T01:00:00Z',
    });
    call
      .mockResolvedValueOnce({
        ok: false,
        failure: { status: 409, code: 'activity-request.not-open' },
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: { assigned: decided.requested, open: null, latest: [decided] },
      });
    mount(data({ open, latest: [open] }));

    fireEvent.click(screen.getByRole('button', { name: 'Withdraw request' }));

    expect(await screen.findByText(/decided or changed meanwhile/)).toBeTruthy();
    expect(call).toHaveBeenLastCalledWith('GET', 'sellers/own-activity-requests');
    expect(await screen.findByText(/Your request was approved on/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Request a change…' })).toBeTruthy();
  });

  it('shows the reason of the latest turned-down request', () => {
    const decided = request({
      status: 'turned-down',
      version: 2,
      decidedAt: '2026-12-19T01:00:00Z',
      reason: 'Please send your food licence first.',
    });
    mount(data({ latest: [decided] }));

    expect(screen.getByText(/Your request was turned down on/)).toBeTruthy();
    expect(screen.getByText('Reason: Please send your food licence first.')).toBeTruthy();
  });
});

describe('business activity request logic', () => {
  it('says what a request adds, removes and which activity becomes the main one', () => {
    expect(
      changeOf(
        { mainActivityId: BUTCHER, extraActivityIds: [BAKERY] },
        { mainActivityId: GROCERY, extraActivityIds: [BUTCHER] },
      ),
    ).toEqual({ added: [GROCERY], removed: [BAKERY], newMain: GROCERY });
  });

  it('compares sets whatever the order of the extras', () => {
    expect(
      sameSet(
        { mainActivityId: BUTCHER, extraActivityIds: [BAKERY, GROCERY] },
        { mainActivityId: BUTCHER, extraActivityIds: [GROCERY, BAKERY] },
      ),
    ).toBe(true);
    expect(
      sameSet(
        { mainActivityId: BUTCHER, extraActivityIds: [] },
        { mainActivityId: BAKERY, extraActivityIds: [] },
      ),
    ).toBe(false);
  });

  it('tells about the latest decision only when nothing is waiting and it was not withdrawn', () => {
    const approved = request({ status: 'approved' });
    expect(lastDecided({ assigned: approved.before, open: null, latest: [approved] })).toBe(
      approved,
    );
    const withdrawn = request({ status: 'withdrawn' });
    expect(lastDecided({ assigned: approved.before, open: null, latest: [withdrawn] })).toBeNull();
  });

  it('maps refusals to messages and fields', () => {
    expect(
      requestProblemOf({
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'extraActivityIds.1', code: 'not-active' }] },
      }),
    ).toEqual({
      form: null,
      fields: { extraActivityIds: 'store-profile.activities.request.error.not-active' },
    });
    expect(requestProblemOf({ status: 429, code: 'activity-request.too-many' }).form).toBe(
      'store-profile.activities.request.error.too-many',
    );
    expect(
      requestProblemOf({
        status: 429,
        code: 'request.throttled',
        details: { retryAfterSeconds: 9 },
      }),
    ).toEqual({
      form: 'store-profile.activities.request.error.throttled',
      fields: {},
      retryAfterSeconds: 9,
    });
    expect(requestProblemOf({ status: 0, code: 'network' }).form).toBe(
      'store-profile.activities.request.error.network',
    );
  });
});
