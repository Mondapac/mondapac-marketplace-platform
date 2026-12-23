// @vitest-environment jsdom
import { Toaster, toast } from '@mondapac/ui';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/content/blog/taxonomy',
  useSearchParams: () => new URLSearchParams('tab=tags'),
}));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../../api/client.ts';
import {
  deletePlan,
  defaultKeep,
  bodyOf,
  formProblem,
  blankForm,
  type AdminTag,
} from './tag-model.ts';
import { TagsTab } from './tags-tab.tsx';

// The Blog Tags super list (blog upgrade PR 2.2): rows, chips as tabs with counts, the edit panel
// with the similar-name warning, and the bulk Merge, Hide and Delete with the skipped report.

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const ok = <T,>(body: T): ApiResult<T> => ({ ok: true, status: 200, body });
const LOCALES = { default: 'en-AU', supported: ['en-AU', 'ms-MY'] };

function tag(n: number, name: string, over: Partial<AdminTag> = {}): AdminTag {
  return {
    id: id(n),
    slug: name.toLowerCase().replace(/ /gu, '-'),
    name,
    names: { 'en-AU': name },
    descriptions: {},
    hidden: false,
    state: 'active',
    mergedIntoId: null,
    mergedIntoName: null,
    mergedAt: null,
    counts: { live: 2, all: 3 },
    lastUsedAt: '2026-12-20T01:00:00Z',
    notOnAnyPost: false,
    deletable: false,
    missingLocales: ['ms-MY'],
    similarTo: null,
    ...over,
  };
}

const lamb = tag(1, 'Lamb', {
  counts: { live: 14, all: 14 },
  names: { 'en-AU': 'Lamb', 'ms-MY': 'Kambing' },
  missingLocales: [],
});
const lambRecipes = tag(2, 'lamb recipes', {
  counts: { live: 2, all: 2 },
  similarTo: { id: id(1), name: 'Lamb' },
});
const midAutumn = tag(3, 'Mid-autumn', {
  counts: { live: 0, all: 0 },
  lastUsedAt: null,
  notOnAnyPost: true,
  deletable: true,
});
const rows = [lamb, lambRecipes, midAutumn];

type Answer = (method: string, path: string, body: unknown) => ApiResult<unknown> | undefined;

function serve(answer: Answer = () => undefined) {
  call.mockImplementation((method: string, path: string, body?: unknown) => {
    const given = answer(method, path, body);
    if (given !== undefined) return Promise.resolve(given);
    if (method === 'GET' && path.startsWith('lists/admin/saved-filters')) {
      return Promise.resolve(ok({ items: [], canShare: true }));
    }
    if (method === 'GET' && path.startsWith('blog/admin/taxonomy/tags/merge-preview')) {
      return Promise.resolve(ok({ live: 15, all: 15, overlap: 1 }));
    }
    if (method === 'GET' && path.startsWith('blog/admin/taxonomy/tags/similar')) {
      return Promise.resolve(ok({ tags: [] }));
    }
    if (method === 'GET' && path.startsWith('blog/admin/taxonomy/tags')) {
      return Promise.resolve(
        ok({
          items: rows,
          chips: {
            all: 3,
            unused: 1,
            deletable: 1,
            'missing-translation': 2,
            merged: 0,
            hidden: 0,
          },
          total: 3,
          page: 1,
          pageSize: 25,
          paging: 'pages',
          hasNext: false,
          hasMore: false,
          locales: LOCALES,
        }),
      );
    }
    return Promise.resolve(ok({}));
  });
}

function mount(canEdit = true) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <TagsTab
        paging="pages"
        accountId="acc-1"
        marketId="AU"
        zone="Australia/Brisbane"
        canEdit={canEdit}
        csrfToken="csrf-1"
      />
      <Toaster labels={{ region: 'Action notifications', close: 'Close notification' }} />
    </NextIntlClientProvider>,
  );
}

const writes = () => call.mock.calls.filter(([method]) => method !== 'GET');
const tick = (name: string) =>
  fireEvent.click(screen.getAllByRole('checkbox', { name: `Select ${name}` })[0]!);
async function bulk(item: string) {
  fireEvent.click(screen.getAllByRole('button', { name: /Bulk action/u })[0]!);
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
}

beforeEach(() => {
  call.mockReset();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  toast.dismiss();
  cleanup();
});

describe('admin blog tags super list', () => {
  it('lists the tags with their badges and asks the tag route with the Market paging', async () => {
    serve();
    mount();
    expect((await screen.findAllByText('lamb recipes')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Similar to Lamb').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Not on any post').length).toBeGreaterThan(0);
    expect(screen.getAllByText('/blog/tag/mid-autumn').length).toBeGreaterThan(0);
    const list = call.mock.calls
      .map(([, path]) => String(path))
      .find((path) => path.startsWith('blog/admin/taxonomy/tags?') && path.includes('paging'));
    expect(list).toBeDefined();
    const query = new URLSearchParams(list!.split('?')[1]);
    expect(query.get('paging')).toBe('pages');
    expect(query.get('sort')).toBe('name');
    // The chips are the tabs, with their counts.
    await waitFor(() =>
      expect(
        screen.getAllByText(/Can be deleted/u).some((el) => /\(1\)|1/u.test(el.textContent ?? '')),
      ).toBe(true),
    );
  });

  it('deletes only the deletable ticked tags, says first which are skipped and names them after', async () => {
    serve((method, path) =>
      method === 'POST' && path === 'blog/admin/taxonomy/tags/delete'
        ? ok({ deleted: [id(3)], skipped: [] })
        : undefined,
    );
    mount();
    await screen.findAllByText('Mid-autumn');
    tick('Mid-autumn');
    tick('Lamb');
    await bulk('Delete…');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/1 will be deleted, 1 will be skipped/u)).toBeTruthy();
    expect(within(dialog).getByText('Skipped: Lamb')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete 1 tag' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]!.slice(0, 3)).toEqual([
      'POST',
      'blog/admin/taxonomy/tags/delete',
      { ids: [id(3)] },
    ]);
    expect(await screen.findByText('Skipped (used by posts): Lamb')).toBeTruthy();
  });

  it('turns bulk Delete off when no ticked tag can be deleted', async () => {
    serve();
    mount();
    await screen.findAllByText('Lamb');
    tick('Lamb');
    fireEvent.click(screen.getAllByRole('button', { name: /Bulk action/u })[0]!);
    const item = await screen.findByRole('menuitem', { name: 'Delete…' });
    expect(
      item.getAttribute('aria-disabled') === 'true' || item.hasAttribute('data-disabled'),
    ).toBe(true);
  });

  it('merges ticked tags into the one kept, showing the distinct posts and the redirect', async () => {
    serve((method, path) =>
      method === 'POST' && path === 'blog/admin/taxonomy/tags/merge' ? ok(lamb) : undefined,
    );
    mount();
    await screen.findAllByText('lamb recipes');
    tick('Lamb');
    tick('lamb recipes');
    await bulk('Merge…');
    const dialog = await screen.findByRole('dialog');
    // The tag with the most posts is kept by default.
    expect(
      within(dialog).getByRole<HTMLInputElement>('radio', { name: 'Lamb (14 posts)' }).checked,
    ).toBe(true);
    expect(
      await within(dialog).findByText(/Result: Lamb · 15 posts \(1 post had both\)/u),
    ).toBeTruthy();
    expect(within(dialog).getByText('/blog/tag/lamb-recipes → /blog/tag/lamb')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Merge tags' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]!.slice(0, 3)).toEqual([
      'POST',
      'blog/admin/taxonomy/tags/merge',
      { targetId: id(1), sourceIds: [id(2)] },
    ]);
  });

  it('hides a tag from its row menu at once, with Undo', async () => {
    serve((method, path, body) =>
      method === 'POST' && path === 'blog/admin/taxonomy/tags/hidden'
        ? ok({ changed: (body as { ids: string[] }).ids, skipped: [] })
        : undefined,
    );
    mount();
    await screen.findAllByText('Lamb');
    fireEvent.click(screen.getAllByRole('button', { name: 'Actions for Lamb' })[0]!);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Hide from site' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]!.slice(0, 3)).toEqual([
      'POST',
      'blog/admin/taxonomy/tags/hidden',
      { ids: [id(1)], hidden: true },
    ]);
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[1]![2]).toEqual({ ids: [id(1)], hidden: false });
  });

  it('keeps the open panel in step with a row Hide, and never sends Shown on site back on save', async () => {
    serve((method, path, body) => {
      if (method === 'POST' && path === 'blog/admin/taxonomy/tags/hidden') {
        return ok({ changed: (body as { ids: string[] }).ids, skipped: [] });
      }
      if (method === 'PUT' && path === `blog/admin/taxonomy/tags/${id(1)}`) {
        return ok({ ...lamb, name: 'Lamb meat', names: { 'en-AU': 'Lamb meat' }, hidden: true });
      }
      return undefined;
    });
    mount();
    await screen.findAllByText('Lamb');
    fireEvent.click(screen.getAllByRole('button', { name: 'Actions for Lamb' })[0]!);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const shown = await screen.findByRole('switch', { name: /Shown on site/u });
    expect(shown.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getAllByRole('button', { name: 'Actions for Lamb' })[0]!);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Hide from site' }));
    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: /Shown on site/u }).getAttribute('aria-checked'),
      ).toBe('false'),
    );
    fireEvent.change(screen.getByLabelText(/Name \(en-AU\)/u), { target: { value: 'Lamb meat' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save/u }));
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes().map(([method, path]) => `${method} ${path}`)).toEqual([
      'POST blog/admin/taxonomy/tags/hidden',
      `PUT blog/admin/taxonomy/tags/${id(1)}`,
    ]);
  });

  it('offers Delete only for a tag no post ever used', async () => {
    serve();
    mount();
    await screen.findAllByText('Lamb');
    fireEvent.click(screen.getAllByRole('button', { name: 'Actions for Lamb' })[0]!);
    const item = await screen.findByRole('menuitem', { name: /Delete…/u });
    expect(
      item.getAttribute('aria-disabled') === 'true' || item.hasAttribute('data-disabled'),
    ).toBe(true);
  });

  it('adds a tag from the panel, warning about a similar name with "Use Lamb instead"', async () => {
    serve((method, path) => {
      if (method === 'GET' && path.startsWith('blog/admin/taxonomy/tags/similar')) {
        return ok({
          tags: [
            { id: id(1), slug: 'lamb', name: 'Lamb', hidden: false, mergedIntoId: null, posts: 14 },
          ],
        });
      }
      if (method === 'POST' && path === 'blog/admin/taxonomy/tags') {
        return ok(tag(9, 'Lamb dishes', { counts: { live: 0, all: 0 } }));
      }
      if (method === 'GET' && path === `blog/admin/taxonomy/tags/${id(1)}`) return ok(lamb);
      return undefined;
    });
    mount();
    await screen.findAllByText('Lamb');
    fireEvent.click(screen.getAllByRole('button', { name: 'Add tag' })[0]!);
    fireEvent.change(await screen.findByLabelText(/Name \(en-AU\)/u), {
      target: { value: 'Lamb dishes' },
    });
    expect(screen.getByLabelText<HTMLInputElement>(/Web address/u).value).toBe('lamb-dishes');
    expect(
      await screen.findByRole('button', { name: 'Use Lamb instead' }, { timeout: 2000 }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Save/u }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]!.slice(0, 3)).toEqual([
      'POST',
      'blog/admin/taxonomy/tags',
      { names: { 'en-AU': 'Lamb dishes' }, descriptions: {}, slug: 'lamb-dishes' },
    ]);
  });

  it('keeps the list read only without the taxonomy key', async () => {
    serve();
    mount(false);
    await screen.findAllByText('Lamb');
    expect(screen.queryByRole('button', { name: 'Add tag' })).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'Actions for Lamb' })[0]!);
    expect(await screen.findByRole('menuitem', { name: 'View' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Hide from site' })).toBeNull();
  });
});

describe('tag model', () => {
  it('splits a bulk delete into deleted and skipped, and keeps the busiest tag on a merge', () => {
    expect(deletePlan(rows)).toEqual({ deleting: [midAutumn], skipping: [lamb, lambRecipes] });
    expect(defaultKeep([lambRecipes, lamb])?.id).toBe(id(1));
    // A hidden tag is never the default keep, however busy.
    expect(defaultKeep([{ ...lamb, hidden: true }, lambRecipes])?.id).toBe(id(2));
  });

  it('sends every name, clears a removed description, and the address only when it changed', () => {
    const stored = tag(5, 'Eid', {
      names: { 'en-AU': 'Eid', 'ms-MY': 'Raya' },
      descriptions: { 'ms-MY': 'Hari Raya' },
    });
    expect(
      bodyOf(
        {
          names: { 'en-AU': ' Eid ', 'ms-MY': 'Raya' },
          descriptions: { 'ms-MY': '' },
          slug: 'eid',
          slugTouched: true,
          hidden: false,
        },
        LOCALES,
        stored,
      ),
    ).toEqual({ names: { 'en-AU': 'Eid', 'ms-MY': 'Raya' }, descriptions: { 'ms-MY': null } });
    expect(formProblem(blankForm(), LOCALES, true)).toEqual({ field: 'name', locale: 'en-AU' });
    expect(
      formProblem(
        { ...blankForm(), names: { 'en-AU': 'X' }, descriptions: { 'ms-MY': 'only' } },
        LOCALES,
        true,
      ),
    ).toEqual({ field: 'description-without-name', locale: 'ms-MY' });
    expect(
      formProblem(
        { ...blankForm(), names: { 'en-AU': 'X y' }, slug: 'Bad Slug', slugTouched: true },
        LOCALES,
        true,
      ),
    ).toEqual({ field: 'slug' });
  });
});
