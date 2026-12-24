// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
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
import { gatesOf, POPUP_EDIT_PERMISSION, type PopupSummary } from './popup-types.ts';
import { PopupsList } from './popups-list.tsx';
import { PopupsView } from './popups-view.tsx';

const call = vi.mocked(callApi);

const row = (id: string, name: string, status: PopupSummary['status']): PopupSummary => ({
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
});

const items = [
  row('0190a000-0000-7000-8000-0000000000a1', 'Summer offer', 'live'),
  row('0190a000-0000-7000-8000-0000000000a2', 'First order', 'draft'),
  {
    ...row('0190a000-0000-7000-8000-0000000000a3', 'Seller launch', 'live'),
    attention: ['target-not-served', 'offer-missing'],
  },
];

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
afterEach(cleanup);

describe('popups list', () => {
  it('shows the popups of the Market with the header action', async () => {
    mount([POPUP_EDIT_PERMISSION]);
    expect((await screen.findAllByText('Summer offer')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('First order').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'New popup' }).length).toBeGreaterThan(0);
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
});

describe('popups page', () => {
  const page = (off: boolean) =>
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <PopupsView
          permissionKeys={['storefront.popup.read']}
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
});
