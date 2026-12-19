// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => '/catalog/categories/x',
  useSearchParams: () => new URLSearchParams(),
}));

import { callApi, type ApiResult } from '../api/client.ts';
import { categoryChangesHref, CategoryRevisions } from './category-revisions.tsx';

// The History tab of a category on its own page (revision history phase 2): the Changes view is
// the shared super list on the category's routes, with its own saved-filter key, and the
// Timeline's "Show all" focus narrows it to one revision.

const call = vi.mocked(callApi);
const CATEGORY = '0190a000-0000-7000-8000-000000000002';
const ok = (body: unknown): ApiResult<unknown> => ({ ok: true, status: 200, body });

function serve(routes: Record<string, ApiResult<unknown>>) {
  call.mockImplementation(((method: string, path: string) => {
    const key = `${method} ${path}`;
    const hit = Object.keys(routes)
      .filter((prefix) => key.startsWith(prefix))
      .sort((a, b) => b.length - a.length)[0];
    return Promise.resolve(
      hit === undefined ? { ok: false, failure: { status: 500, code: 'x' } } : routes[hit],
    );
  }) as never);
}

const change = {
  revisionNo: 3,
  group: 'added',
  field: 'keyword.en.added',
  label: 'Keyword added',
  item: 'yoghurt',
  locale: 'en',
  before: '—',
  after: 'yoghurt',
  at: '2026-11-28T07:24:00.000Z',
  by: { kind: 'member', displayName: 'Sara K.' },
  source: 'admin',
};

afterEach(() => {
  cleanup();
  call.mockReset();
  push.mockReset();
});

describe('CategoryRevisions', () => {
  it('opens the Changes super list on the revision the address names, with its own saved filters', async () => {
    serve({
      'GET lists/admin/saved-filters?listKey=admin.catalog.category-changes': ok({
        items: [],
        canShare: false,
      }),
      [`GET catalog/admin/categories/${CATEGORY}/changes?`]: ok({
        total: 1,
        page: 1,
        pageSize: 25,
        paging: 'pages',
        hasNext: false,
        items: [change],
      }),
    });
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
        <CategoryRevisions
          categoryId={CATEGORY}
          list={{ paging: 'pages', accountId: 'a', marketId: 'AU', csrfToken: 't' }}
          initialView="changes"
          initialFocus={{ revision: 3, group: 'added' }}
        />
      </NextIntlClientProvider>,
    );
    expect(await screen.findByText('Showing changes in revision 3.')).toBeTruthy();
    expect((await screen.findAllByText('Keyword added')).length).toBeGreaterThan(0);
    await waitFor(() =>
      expect(
        call.mock.calls.some(
          ([method, path]) =>
            method === 'GET' &&
            String(path).startsWith(`catalog/admin/categories/${CATEGORY}/changes?`) &&
            String(path).includes('revision=3'),
        ),
      ).toBe(true),
    );
    expect(
      call.mock.calls.some(([, path]) =>
        String(path).includes('listKey=admin.catalog.category-changes'),
      ),
    ).toBe(true);
    // "Show all revisions" drops the focus and reads every revision again.
    fireEvent.click(screen.getByRole('button', { name: 'Show all revisions' }));
    await waitFor(() => expect(screen.queryByText('Showing changes in revision 3.')).toBeNull());
  });

  it('builds the page address the pane opens for Changes and "Show all"', () => {
    expect(categoryChangesHref(CATEGORY, null)).toBe(
      `/catalog/categories/${CATEGORY}?tab=history&view=changes`,
    );
    expect(categoryChangesHref(CATEGORY, { revision: 4, group: 'translations' })).toBe(
      `/catalog/categories/${CATEGORY}?tab=history&view=changes&revision=4&group=translations`,
    );
  });
});
