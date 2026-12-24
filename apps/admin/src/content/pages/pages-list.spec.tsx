// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { expectToast } from '../../../test/toast-spy.ts';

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
  page({
    id: '0190a000-0000-7000-8000-0000000000a2',
    kind: 'dynamic',
    systemKey: null,
    slug: 'eid-hours',
    path: '/l/eid-hours',
    templateKey: 'info-page',
    title: 'Eid hours',
    status: 'draft',
    hasDraft: true,
    updatedAt: '2026-12-13T00:00:00Z',
  }),
];

function mount(
  canEdit = true,
  storefrontOrigin: string | null = 'https://www.example.test',
  canArchive = true,
) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PagesList
        paging="pages"
        accountId="acc-1"
        marketId="AU"
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
        canEdit={canEdit}
        canArchive={canArchive}
        storefrontOrigin={storefrontOrigin}
        heading={<button type="button">New page</button>}
      />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  call.mockImplementation((_method, path) =>
    Promise.resolve(
      String(path).includes('/counts')
        ? { ok: true, status: 200, body: { counts: { published: 1, default: 1 } } }
        : {
            ok: true,
            status: 200,
            body: { items, total: 3, page: 1, pageSize: 25, paging: 'pages', hasNext: false },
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

describe('archive and delete from a row', () => {
  const DRAFT = 'storefront/admin/pages/0190a000-0000-7000-8000-0000000000a2';
  const LIVE = 'storefront/admin/pages/0190a000-0000-7000-8000-0000000000a1';
  const openMenu = async (name: string) => {
    await screen.findAllByText('Eid hours');
    fireEvent.click(screen.getAllByRole('button', { name: `Actions for ${name}` })[0]!);
    return screen.getAllByRole('menuitem').map((item) => item.textContent?.trim());
  };
  const pick = (name: string) => fireEvent.click(screen.getByRole('menuitem', { name }));
  const inDialog = (name: string) => {
    const button = Array.from(document.querySelectorAll('dialog[open] button')).find(
      (entry) => entry.textContent?.trim() === name,
    );
    if (button === undefined) throw new Error(`no ${name} button`);
    fireEvent.click(button);
  };
  const reads = (part: string) =>
    call.mock.calls.filter((args) => args[0] === 'GET' && String(args[1]).includes(part)).length;
  const answerWrites = (answer: unknown) => {
    const reading = call.getMockImplementation()!;
    call.mockImplementation((method, ...rest) =>
      method === 'GET' ? reading(method, ...rest) : (Promise.resolve(answer) as never),
    );
  };

  it('offers Delete for a page never published, Archive for a landing page, neither for a site page', async () => {
    mount();
    const draft = await openMenu('Eid hours');
    expect(draft).toEqual(expect.arrayContaining(['Archive', 'Delete']));
    cleanup();
    mount();
    const live = await openMenu('Ramadan specials');
    expect(live).toContain('Archive');
    expect(live).not.toContain('Delete');
    cleanup();
    mount();
    const system = await openMenu('home');
    expect(system).not.toContain('Archive');
    expect(system).not.toContain('Delete');
  });

  it('offers neither without the archive key', async () => {
    mount(true, null, false);
    expect(await openMenu('Eid hours')).toEqual(['Edit']);
  });

  it('deletes after the title is typed, then reads the list and its counts again', async () => {
    answerWrites({ ok: true, status: 204, body: null });
    mount();
    await openMenu('Eid hours');
    pick('Delete');
    fireEvent.change(screen.getByLabelText(/Type the page title/), {
      target: { value: 'Eid hours' },
    });
    const before = [reads('/list'), reads('/counts')] as const;
    inDialog('Delete page');
    await expectToast('Page deleted.', 'success');
    expect(call).toHaveBeenCalledWith('DELETE', DRAFT, undefined, 'csrf-1');
    await waitFor(() => {
      expect(reads('/list')).toBeGreaterThan(before[0]);
      expect(reads('/counts')).toBeGreaterThan(before[1]);
    });
    expect(document.querySelector('dialog[open]')).toBeNull();
  });

  it('archives a published page with a redirect, then reads the list again', async () => {
    answerWrites({ ok: true, status: 200, body: {} });
    mount();
    await openMenu('Ramadan specials');
    pick('Archive');
    fireEvent.change(screen.getByLabelText(/Send buyers to/), { target: { value: '/offers' } });
    const before = reads('/list');
    inDialog('Archive page');
    await waitFor(() => expect(reads('/list')).toBeGreaterThan(before));
    expect(call).toHaveBeenCalledWith(
      'POST',
      `${LIVE}/archive`,
      { redirectTo: '/offers' },
      'csrf-1',
    );
  });
});
