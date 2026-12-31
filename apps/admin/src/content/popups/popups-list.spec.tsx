// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/content/popups',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import {
  gatesOf,
  POPUP_EDIT_PERMISSION,
  type PopupOfferView,
  type PopupRow,
  type PopupWhere,
} from './popup-types.ts';
import { PopupsList } from './popups-list.tsx';
import { PopupsView } from './popups-view.tsx';

const call = vi.mocked(callApi);

const page = (
  scope: PopupWhere['scope'],
  names: string[] = [],
  state: PopupWhere['state'] = 'ok',
): PopupWhere => ({
  scope,
  scopeId: scope === 'home' || scope === 'all' ? null : '0190a000-0000-7000-8000-0000000000c1',
  includeSubcategories: scope === 'category',
  names,
  state,
});
const offer = (patch: Partial<PopupOfferView>): PopupOfferView => ({
  ref: { kind: 'promotion', id: '0190a000-0000-7000-8000-0000000000d1' },
  status: 'found',
  state: 'live',
  heldBy: null,
  label: 'Eid',
  startsAt: null,
  endsAt: null,
  timeZone: 'Australia/Brisbane',
  offerText: '15% off',
  terms: null,
  ...patch,
});

const row = (id: string, name: string, status: PopupRow['status']): PopupRow => ({
  id,
  format: 'modal',
  internalName: name,
  status,
  startsAt: '2026-12-01T00:00:00Z',
  endsAt: '2026-12-31T00:00:00Z',
  priority: 50,
  hasDraft: false,
  updatedAt: '2026-12-02T00:00:00Z',
  attention: [],
  where: [page('home')],
  devices: 'all',
  offer: null,
  views: { shown: 0, used: 0 },
});

const items = [
  row('0190a000-0000-7000-8000-0000000000a1', 'Summer offer', 'live'),
  row('0190a000-0000-7000-8000-0000000000a2', 'First order', 'draft'),
  {
    ...row('0190a000-0000-7000-8000-0000000000a3', 'Seller launch', 'live'),
    attention: ['target-not-served', 'offer-missing'],
  },
];

/** The desktop table's row of a popup, by its columns' text. */
const cellsOf = (name: string) =>
  within(screen.getAllByRole('link', { name })[0]!.closest('tr')!)
    .getAllByRole('cell')
    .map((cell) => cell.textContent);

function answerWith(rows: readonly PopupRow[]) {
  call.mockImplementation((_method, path) =>
    Promise.resolve({
      ok: true,
      status: 200,
      body: String(path).includes('/counts')
        ? { counts: {} }
        : { items: rows, total: 1, page: 1, pageSize: 25, paging: 'pages', hasNext: false },
    }),
  );
}

function mount(keys: string[]) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PopupsList
        paging="pages"
        accountId="acc-1"
        marketId="AU"
        zone="Australia/Brisbane"
        csrfToken="csrf-1"
        gates={gatesOf(keys)}
        onOpen={vi.fn()}
        refreshKey={0}
        headerAction={<button type="button">New popup</button>}
        dialogs={null}
      />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  // A time names its year only when that is not the year of today: the clock decides it.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T00:00:00.000Z') });
  // jsdom has no dialog.
  HTMLDialogElement.prototype.showModal = function open(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
  vi.clearAllMocks();
  call.mockImplementation((_method, path) =>
    Promise.resolve(
      String(path).includes('/counts')
        ? { ok: true, status: 200, body: { counts: { live: 2, draft: 1, attention: 1, all: 3 } } }
        : {
            ok: true,
            status: 200,
            body: { items, total: 2, page: 1, pageSize: 25, paging: 'pages', hasNext: false },
          },
    ),
  );
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('popups list', () => {
  it('shows the popups of the Market with the header action', async () => {
    mount([POPUP_EDIT_PERMISSION]);
    expect((await screen.findAllByText('Summer offer')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('First order').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'New popup' }).length).toBeGreaterThan(0);
  });

  it('says a live one is hidden while its campaign does not run, from one read for the page', async () => {
    const answer = call.getMockImplementation()!;
    call.mockImplementation((method, path, ...rest) =>
      String(path).startsWith('marketing/admin/content-campaigns?')
        ? Promise.resolve({
            ok: true,
            status: 200,
            body: {
              byCampaignDates: true,
              items: items
                .filter((_, index) => index < 2)
                .map(({ id }) => ({
                  id,
                  hidden: true,
                  campaigns: [
                    {
                      id: 'c1',
                      name: 'Ramadan 2027',
                      state: 'SCHEDULED',
                      startsAt: '2027-02-07T14:00:00Z',
                      endsAt: '2027-03-09T14:00:00Z',
                    },
                  ],
                })),
            },
          })
        : answer(method, path, ...rest),
    );
    mount([]);
    expect((await screen.findAllByText('Hidden by campaign')).length).toBeGreaterThan(0);
    const rowOf = (name: string) =>
      screen.getAllByRole('link', { name })[0]!.closest('tr')!.textContent;
    expect(rowOf('Summer offer')).toContain('“Ramadan 2027” starts 8 Feb 2027');
    // A draft is not on the site anyway.
    expect(rowOf('First order')).not.toContain('Hidden by campaign');
    const reads = call.mock.calls.filter(([, path]) => String(path).startsWith('marketing/'));
    expect(reads).toHaveLength(1);
  });

  it('names a sign-up form, says it has no end date, and filters by it', async () => {
    const form = row('0190a000-0000-7000-8000-0000000000a4', 'Guest sign-up', 'draft');
    answerWith([{ ...form, layout: 'sign-up', endsAt: '9999-12-31T00:00:00Z', noEnd: true }]);
    mount([]);
    await screen.findAllByText('Guest sign-up');
    const cells = cellsOf('Guest sign-up').join('|');
    expect(cells).toContain('Sign-up form');
    expect(cells).toMatch(/1 Dec[^|]* – no end date/u);
    expect(cells).not.toContain('9999');
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    const panel = within(await screen.findByRole('dialog', { name: /^Filter/u }));
    fireEvent.change(panel.getByLabelText('Field'), { target: { value: 'kind' } });
    expect(
      within(panel.getByLabelText('Value')).getByRole('option', { name: 'Sign-up form' }),
    ).toBeTruthy();
  });

  it('marks a popup the site does not show where it is aimed, and has a Needs attention view', async () => {
    mount([]);
    expect((await screen.findAllByText('Partly or not shown on the site')).length).toBeGreaterThan(
      0,
    );
    expect(screen.getAllByText('Offer no longer exists').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^Needs attention/u).length).toBeGreaterThan(0);
  });

  it('shows the Needs attention count on its view', async () => {
    mount([]);
    await screen.findAllByText('Summer offer');
    await waitFor(() =>
      expect(
        screen
          .getAllByText(/^Needs attention/u)
          .some((tab) => /^Needs attention\D*1\D*$/u.test(tab.textContent ?? '')),
      ).toBe(true),
    );
  });

  it('asks the popups route for the list and the counts', async () => {
    mount([]);
    await screen.findAllByText('Summer offer');
    await waitFor(() => {
      const paths = call.mock.calls.map((args) => String(args[1]));
      expect(
        paths.some((p) => p.startsWith('storefront/admin/popups') && !p.includes('/counts')),
      ).toBe(true);
      expect(paths.some((p) => p.includes('storefront/admin/popups/counts'))).toBe(true);
    });
  });

  it('says where a popup is shown, its offer, its views and why it needs a person', async () => {
    answerWith([
      {
        ...row('0190a000-0000-7000-8000-0000000000a1', 'Eid specials', 'live'),
        where: [page('home'), page('category', ['Meat', 'Lamb'])],
        devices: 'mobile',
        offer: offer({ state: 'ended', endsAt: '2020-12-20T02:00:00Z' }),
        views: { shown: 1980, used: 61 },
        attention: ['offer-ended', 'ends-soon', 'a-new-reason'],
      },
    ]);
    mount([]);
    await screen.findAllByText('Eid specials');
    const text = cellsOf('Eid specials').join('|');
    expect(text).toContain('Home · Meat › Lamb (+ sub)');
    expect(text).toContain('Phones only');
    expect(text).toContain('15% off · Eid');
    expect(text).toContain('~1,980');
    expect(text).toContain('3.1%');
    expect(text).toContain('Offer ended 20 Dec');
    expect(text).toContain('Ends soon: 31 Dec');
    expect(text).toContain('Needs attention');
    expect(text).not.toContain('Unknown');
  });

  it('reads Unknown, never ended or 0, for what could not be checked', async () => {
    answerWith([
      {
        ...row('0190a000-0000-7000-8000-0000000000a1', 'Quiet', 'live'),
        where: [page('category', [], 'unknown')],
        offer: offer({ status: 'unavailable', state: 'unknown', offerText: null, label: null }),
        views: null,
      },
    ]);
    mount([]);
    await screen.findAllByText('Quiet');
    const cells = cellsOf('Quiet');
    expect(cells.join('|')).toContain('Category: unknown');
    expect(cells.filter((cell) => cell?.endsWith('Unknown')).length).toBe(4);
  });

  it('shows 0 views for a live popup and none for one never shown', async () => {
    answerWith([
      row('0190a000-0000-7000-8000-0000000000a1', 'Live one', 'live'),
      row('0190a000-0000-7000-8000-0000000000a2', 'Draft one', 'draft'),
    ]);
    mount([]);
    await screen.findAllByText('Live one');
    expect(cellsOf('Live one')).toContain('0');
    expect(cellsOf('Draft one')).not.toContain('0');
  });
});

describe('popups page', () => {
  const page = (off: boolean, keys = ['storefront.popup.read']) =>
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <PopupsView
          permissionKeys={keys}
          csrfToken="csrf-1"
          paging="pages"
          off={off}
          accountId="acc-1"
          marketId="AU"
          zone="Australia/Brisbane"
        />
      </NextIntlClientProvider>,
    );

  it('warns above the list only while popups are off, and always links to the settings', async () => {
    page(true);
    expect(screen.getByText(/Live rows are not shown to buyers/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open popup settings' }).getAttribute('href')).toBe(
      '/content/popups/settings',
    );
    cleanup();
    page(false);
    await screen.findAllByText('Summer offer');
    expect(screen.queryByText(/Live rows are not shown to buyers/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe(
      '/content/popups/settings',
    );
  });

  it('keeps the warning and the settings link above the calendar', async () => {
    page(true);
    fireEvent.click(await screen.findByRole('radio', { name: 'Calendar' }));
    expect(screen.getByText(/Live rows are not shown to buyers/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Settings' })).toBeTruthy();
  });

  it('duplicates from the row menu and opens the copy, only for an editor', async () => {
    const menu = async () => {
      await screen.findAllByText('Summer offer');
      fireEvent.click(screen.getAllByRole('button', { name: 'Actions for Summer offer' })[0]!);
      return screen.findByRole('menu');
    };
    page(false);
    expect(within(await menu()).queryByRole('menuitem', { name: 'Duplicate…' })).toBeNull();
    cleanup();
    page(false, ['storefront.popup.read', POPUP_EDIT_PERMISSION]);
    fireEvent.click(within(await menu()).getByRole('menuitem', { name: 'Duplicate…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Duplicate “Summer offer”?' });
    const copy = '0190a000-0000-7000-8000-0000000000b1';
    // Only the copy is answered so: a list read behind the dialog still gets a list.
    const lists = call.getMockImplementation()!;
    call.mockImplementation((method, path, ...rest) =>
      method === 'POST'
        ? Promise.resolve({ ok: true, status: 201, body: { id: copy } } as never)
        : lists(method, path, ...rest),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Duplicate' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/content/popups/${copy}`));
    expect(call.mock.calls.filter(([method]) => method === 'POST').map(([, path]) => path)).toEqual(
      [`storefront/admin/popups/${items[0]!.id}/duplicate`],
    );
  });
});
