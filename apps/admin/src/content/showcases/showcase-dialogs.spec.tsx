// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { ShowcaseBulkDialog } from './showcase-bulk-dialog.tsx';
import { ShowcaseCreateDialog, ShowcasePublishDialog } from './showcase-dialogs.tsx';
import type { ShowcaseDetail, ShowcaseSummary } from './showcase-types.ts';

const call = vi.mocked(callApi);
const ID = '0190a000-0000-7000-8000-0000000000a1';

const detail = (checks: ShowcaseDetail['checks'] = []): ShowcaseDetail => ({
  id: ID,
  content: 'product',
  internalName: 'Deals',
  status: 'draft',
  hasDraft: true,
  draft: {
    id: 'v1',
    versionNo: 2,
    updatedAt: '2026-12-22T01:00:00Z',
    publishedAt: null,
    config: null,
    items: { chosen: [], pinned: [], excluded: [] },
  },
  live: null,
  checks,
  usedOn: [],
});

const wrap = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('publish dialog: translations of its own titles (design v5 section 5)', () => {
  const withTitle = (): ShowcaseDetail => {
    const base = detail();
    return {
      ...base,
      draft: {
        ...base.draft!,
        config: { title: 'Weekend deals', subtitle: null, fallback: null } as never,
      },
    };
  };
  const LANGUAGES = {
    languages: [
      {
        code: 'fa',
        englishName: 'Persian',
        nativeName: 'فارسی',
        direction: 'rtl',
        state: 'published',
        percent: 40,
      },
      {
        code: 'ar',
        englishName: 'Arabic',
        nativeName: 'العربية',
        direction: 'rtl',
        state: 'published',
        percent: 0,
      },
      {
        code: 'de',
        englishName: 'German',
        nativeName: 'Deutsch',
        direction: 'ltr',
        state: 'draft',
        percent: 0,
      },
      {
        code: 'ur',
        englishName: 'Urdu',
        nativeName: 'اردو',
        direction: 'rtl',
        state: 'turned-off',
        percent: 0,
      },
    ],
  };
  const row = (status: string, english = 'Weekend deals') => ({
    key: `showcase.${ID}.title`,
    english,
    status,
    text: status === 'missing' ? null : 'x',
    version: 1,
    sensitive: false,
  });
  function answer(rows: Readonly<Record<string, readonly ReturnType<typeof row>[]>>) {
    call.mockImplementation((method, path) => {
      if (path === `storefront/admin/showcases/${ID}`) {
        return Promise.resolve({ ok: true, status: 200, body: withTitle() } as never);
      }
      if (path === 'languages/admin/translation-list/languages') {
        return Promise.resolve({ ok: true, status: 200, body: LANGUAGES } as never);
      }
      if (path.startsWith('languages/admin/translations?')) {
        const language = new URLSearchParams(path.split('?')[1]).get('language')!;
        return Promise.resolve({
          ok: true,
          status: 200,
          body: { rows: rows[language] ?? [] },
        } as never);
      }
      return Promise.resolve({ ok: false, status: 500, failure: { status: 500 } } as never);
    });
  }
  const open = (canTranslate: boolean) =>
    wrap(
      <ShowcasePublishDialog
        showcase={{ id: ID, name: 'Deals' }}
        csrfToken="tok"
        onClose={vi.fn()}
        onDone={vi.fn()}
        onStale={vi.fn()}
        canTranslate={canTranslate}
      />,
    );

  it('warns, without stopping the publish, for each language with no reviewed translation of this English', async () => {
    answer({ fa: [row('reviewed')], ar: [row('missing')] });
    open(true);
    expect(await screen.findByText(/no reviewed translation in Arabic:/)).toBeTruthy();
    expect(screen.queryByText(/Persian/)).toBeNull();
    // German is still a draft language: it has no buyers, so it is not named.
    expect(screen.queryByText(/German/)).toBeNull();
    const publish = screen.getByRole<HTMLButtonElement>('button', { name: 'Publish' });
    expect(publish.disabled).toBe(false);
  });

  it('counts a reviewed translation of an older English as missing (it turns English changed on publish)', async () => {
    answer({ fa: [row('reviewed', 'Old deals')], ar: [row('reviewed')] });
    open(true);
    expect(await screen.findByText(/no reviewed translation in Persian:/)).toBeTruthy();
  });

  it('says nothing when every language is reviewed, and reads nothing without the translation key', async () => {
    answer({ fa: [row('reviewed')], ar: [row('reviewed')] });
    open(true);
    await screen.findByRole('button', { name: 'Publish' });
    await waitFor(() =>
      expect(
        call.mock.calls.filter(([, path]) => path.startsWith('languages/admin/translations?')),
      ).toHaveLength(3),
    );
    expect(screen.queryByText(/no reviewed translation/)).toBeNull();
    cleanup();
    call.mockClear();
    open(false);
    await screen.findByText(/Draft v2 becomes/);
    expect(call.mock.calls.some(([, path]) => path.startsWith('languages/'))).toBe(false);
  });
});

describe('publish dialog', () => {
  it('sends the version and updatedAt it read, and starts on Cancel', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: detail() });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: detail() });
    const onDone = vi.fn();
    wrap(
      <ShowcasePublishDialog
        showcase={{ id: ID, name: 'Deals' }}
        csrfToken="t"
        onClose={vi.fn()}
        onDone={onDone}
        onStale={vi.fn()}
      />,
    );
    const publish = await screen.findByRole('button', { name: 'Publish' });
    await waitFor(() => expect((publish as HTMLButtonElement).disabled).toBe(false));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(publish);
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(call).toHaveBeenLastCalledWith(
      'POST',
      `storefront/admin/showcases/${ID}/publish`,
      { versionId: 'v1', updatedAt: '2026-12-22T01:00:00Z' },
      't',
    );
  });

  it('says the draft changed and offers only Close', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: detail() });
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'storefront.showcase-draft-changed' },
    });
    const onStale = vi.fn();
    const onClose = vi.fn();
    wrap(
      <ShowcasePublishDialog
        showcase={{ id: ID, name: 'Deals' }}
        csrfToken="t"
        onClose={onClose}
        onDone={vi.fn()}
        onStale={onStale}
      />,
    );
    const publish = await screen.findByRole('button', { name: 'Publish' });
    await waitFor(() => expect((publish as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(publish);
    expect(await screen.findByText(/draft was saved after you opened/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
    expect(onStale).toHaveBeenCalled();
  });

  it('blocks the button while a check blocks the publish', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: detail([{ code: 'title-claims-percent', severity: 'block', path: 'config.title' }]),
    });
    wrap(
      <ShowcasePublishDialog
        showcase={{ id: ID, name: 'Deals' }}
        csrfToken="t"
        onClose={vi.fn()}
        onDone={vi.fn()}
        onStale={vi.fn()}
      />,
    );
    expect(await screen.findByText(/states a percentage/i)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Publish' }).disabled).toBe(true);
  });
});

describe('bulk dialog', () => {
  const rows = ['Alpha', 'Beta', 'Gamma'].map((name, index): ShowcaseSummary => ({
    id: `0190a000-0000-7000-8000-0000000000b${index}`,
    content: 'product',
    internalName: name,
    status: 'live',
    startsAt: null,
    endsAt: null,
    hasDraft: false,
    updatedAt: '2026-12-22T00:00:00Z',
    layout: 'carousel',
    sourceKind: 'specials',
    publishedPages: 0,
    draftPages: 0,
  }));

  it('reports a mixed result with the reason for each failure', async () => {
    call
      .mockResolvedValueOnce({ ok: true, status: 200, body: {} })
      .mockResolvedValueOnce({
        ok: false,
        failure: { status: 409, code: 'storefront.showcase-not-live' },
      })
      .mockResolvedValueOnce({
        ok: false,
        failure: { status: 409, code: 'storefront.showcase-in-use' },
      });
    const onFinished = vi.fn();
    wrap(
      <ShowcaseBulkDialog
        kind="archive"
        showcases={rows}
        csrfToken="t"
        onClose={vi.fn()}
        onFinished={onFinished}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Archive now/ }));
    expect(await screen.findByText(/1 showcase was changed/)).toBeTruthy();
    expect(screen.getByText(/Beta: This showcase is not live/)).toBeTruthy();
    expect(screen.getByText(/Gamma: A published page still shows/)).toBeTruthy();
    expect(onFinished).toHaveBeenCalledWith({
      done: 1,
      failed: [
        expect.objectContaining({ name: 'Beta' }),
        expect.objectContaining({ name: 'Gamma' }),
      ],
    });
  });
});

describe('create dialog', () => {
  it('offers products, brands and categories and no "comes later" note', () => {
    wrap(<ShowcaseCreateDialog csrfToken="t" onClose={vi.fn()} />);
    for (const label of ['Products', 'Brands', 'Categories']) {
      expect(screen.getByRole('radio', { name: new RegExp(label, 'u') })).toBeTruthy();
    }
    expect(screen.queryByText(/come later/u)).toBeNull();
    expect(screen.getByText(/cannot be changed after it is created/u)).toBeTruthy();
  });
});
