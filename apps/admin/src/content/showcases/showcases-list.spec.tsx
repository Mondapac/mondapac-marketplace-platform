// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/content/showcases',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { gatesOf, SHOWCASE_EDIT_PERMISSION, type ShowcaseSummary } from './showcase-types.ts';
import { ShowcasesList } from './showcases-list.tsx';

const call = vi.mocked(callApi);

const row = (id: string, name: string, status: ShowcaseSummary['status']): ShowcaseSummary => ({
  id,
  content: 'product',
  internalName: name,
  status,
  startsAt: null,
  endsAt: null,
  hasDraft: false,
  updatedAt: '2026-12-02T00:00:00Z',
  layout: 'carousel',
  sourceKind: 'specials',
  publishedPages: 1,
  draftPages: 0,
});

const items = [
  row('0190a000-0000-7000-8000-0000000000a1', 'Weekend specials', 'live'),
  row('0190a000-0000-7000-8000-0000000000a2', 'Top brands', 'draft'),
];

function mount(keys: string[]) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <ShowcasesList
        paging="pages"
        accountId="acc-1"
        marketId="AU"
        zone="Australia/Brisbane"
        csrfToken="csrf-1"
        gates={gatesOf(keys)}
        onOpen={vi.fn()}
        refreshKey={0}
        headerAction={<button type="button">New showcase</button>}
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
        ? { ok: true, status: 200, body: { counts: { live: 1, draft: 1, all: 2 } } }
        : {
            ok: true,
            status: 200,
            body: { items, total: 2, page: 1, pageSize: 25, paging: 'pages', hasNext: false },
          },
    ),
  );
});
afterEach(cleanup);

describe('showcases list', () => {
  it('shows the showcases of the Market with the header action', async () => {
    mount([SHOWCASE_EDIT_PERMISSION]);
    expect((await screen.findAllByText('Weekend specials')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Top brands').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'New showcase' }).length).toBeGreaterThan(0);
    // The showcase page is not built yet (PR 2): no link leads to it.
    expect(document.querySelector('a[href^="/content/showcases/"]')).toBeNull();
  });

  it('asks the showcases route for the list and the counts', async () => {
    mount([]);
    await screen.findAllByText('Weekend specials');
    await waitFor(() => {
      const paths = call.mock.calls.map((args) => String(args[1]));
      expect(
        paths.some((p) => p.startsWith('storefront/admin/showcases') && !p.includes('/counts')),
      ).toBe(true);
      expect(paths.some((p) => p.includes('storefront/admin/showcases/counts'))).toBe(true);
    });
  });
});
