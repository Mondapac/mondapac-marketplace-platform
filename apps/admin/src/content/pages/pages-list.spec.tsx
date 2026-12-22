// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/content',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import type { PageSummary } from './page-types.ts';
import { PagesList } from './pages-list.tsx';

const call = vi.mocked(callApi);

const page = (patch: Partial<PageSummary>): PageSummary => ({
  id: null,
  kind: 'system',
  systemKey: 'home',
  slug: null,
  path: '/',
  templateKey: 'system.home',
  title: 'home',
  editLevel: 'full',
  status: 'default',
  hasDraft: false,
  publishedVersionNo: null,
  publishedAt: null,
  updatedAt: null,
  ...patch,
});

const items: PageSummary[] = [
  page({}),
  page({
    id: '0190a000-0000-7000-8000-0000000000a1',
    kind: 'dynamic',
    systemKey: null,
    slug: 'ramadan-specials',
    path: '/l/ramadan-specials',
    templateKey: 'campaign-landing',
    title: 'Ramadan specials',
    status: 'published',
    hasDraft: true,
    publishedVersionNo: 3,
    publishedAt: '2026-12-10T00:00:00Z',
    updatedAt: '2026-12-12T00:00:00Z',
  }),
];

function mount(canEdit = true, storefrontOrigin: string | null = 'https://www.example.test') {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PagesList
        paging="pages"
        accountId="acc-1"
        marketId="AU"
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
        canEdit={canEdit}
        storefrontOrigin={storefrontOrigin}
        heading={<button type="button">New page</button>}
      />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  call.mockImplementation((_method, path) =>
    Promise.resolve(
      String(path).includes('/counts')
        ? { ok: true, status: 200, body: { counts: { published: 1, default: 1 } } }
        : {
            ok: true,
            status: 200,
            body: { items, total: 2, page: 1, pageSize: 25, paging: 'pages', hasNext: false },
          },
    ),
  );
});
afterEach(cleanup);

describe('pages list', () => {
  it('shows the pages with their status and the header action', async () => {
    mount();
    expect((await screen.findAllByText('Ramadan specials')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('home').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Published').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Unpublished changes').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'New page' }).length).toBeGreaterThan(0);
  });

  it('opens a saved page by its id and a system page that was never changed by its key', async () => {
    mount();
    const saved = (await screen.findAllByText('Ramadan specials'))
      .map((node) => node.closest('a'))
      .find((link) => link !== null);
    expect(saved?.getAttribute('href')).toBe('/content/pages/0190a000-0000-7000-8000-0000000000a1');
    const system = screen
      .getAllByText('home')
      .map((node) => node.closest('a'))
      .find((link) => link !== null);
    expect(system?.getAttribute('href')).toBe('/content/pages/home');
  });

  it('asks the pages list route and the counts route', async () => {
    mount();
    await screen.findAllByText('Ramadan specials');
    await waitFor(() => {
      const paths = call.mock.calls.map((args) => String(args[1]));
      expect(paths.some((p) => p.startsWith('storefront/admin/pages/list?'))).toBe(true);
      expect(paths.some((p) => p.startsWith('storefront/admin/pages/counts'))).toBe(true);
      // The old unpaged read is never used by the list.
      expect(paths).not.toContain('storefront/admin/pages');
    });
  });
});
