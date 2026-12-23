// @vitest-environment jsdom
import { Toaster, toast } from '@mondapac/ui';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../../api/client.ts';
import type { BlogCategory, TaxonomyRead } from '../categories/category-model.ts';
import { TaxonomyView, type TaxonomyTab } from './taxonomy-view.tsx';

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const ok = <T,>(body: T): ApiResult<T> => ({ ok: true, status: 200, body });
const failed = (
  status: number,
  code: string,
  details?: { fields: { path: string; code: string }[] },
): ApiResult<never> => ({
  ok: false,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});

function category(n: number, name: string, over: Partial<BlogCategory> = {}): BlogCategory {
  return {
    id: id(n),
    slug: name.toLowerCase().replace(/ /gu, '-'),
    position: n,
    parentId: null,
    names: { 'en-AU': name },
    texts: {},
    coverImageId: null,
    shown: true,
    shownOnSite: true,
    hiddenByParent: false,
    state: 'active',
    mergedIntoId: null,
    mergedAt: null,
    archivedAt: null,
    deletable: false,
    counts: { live: 6, all: 8, liveWithSubcategories: 24, allWithSubcategories: 31 },
    ...over,
  };
}

const recipes = category(1, 'Recipes', {
  texts: { 'en-AU': { description: 'Cook at home', seoTitle: null, seoDescription: null } },
  shown: false,
  shownOnSite: false,
});
const quick = category(2, 'Quick dinners', {
  parentId: id(1),
  shownOnSite: false,
  hiddenByParent: true,
});
const ramadan = category(3, 'Ramadan', { parentId: id(1) });
const news = category(4, 'News', { deletable: true });
const old = category(5, 'Old news', { state: 'archived', archivedAt: '2026-12-20T00:00:00Z' });
const merged = category(6, 'Halal guide', {
  state: 'merged',
  mergedIntoId: id(4),
  mergedAt: '2026-12-21T00:00:00Z',
});

const taxonomy: TaxonomyRead = {
  categories: [recipes, quick, ramadan, news, old, merged],
  tags: [{ id: id(9), slug: 'eid', name: 'Eid' }],
  locales: { default: 'en-AU', supported: ['en-AU', 'ms-MY'] },
};

/** Answers the read with `data`, and each write with `answer(method, path, body)`. */
function serve(
  data: TaxonomyRead = taxonomy,
  answer: (method: string, path: string, body: unknown) => ApiResult<unknown> = () => ok({}),
) {
  call.mockImplementation((method: string, path: string, body: unknown) =>
    Promise.resolve(method === 'GET' ? ok(data) : answer(method, path, body)),
  );
}
function show(canEdit = true, tab: TaxonomyTab = 'categories') {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <TaxonomyView canEdit={canEdit} csrfToken="csrf-1" tab={tab} />
      <Toaster labels={{ region: 'Action notifications', close: 'Close notification' }} />
    </NextIntlClientProvider>,
  );
}
async function pick(row: string, item: string) {
  fireEvent.click(await screen.findByRole('button', { name: `Actions for ${row}` }));
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
}
const writes = () => call.mock.calls.filter(([method]) => method !== 'GET');
const reads = () => call.mock.calls.filter(([method]) => method === 'GET');
const rowOf = (name: string): HTMLElement =>
  screen.getByRole('button', { name: new RegExp(`^${name}`, 'u') }).closest('li')!;

describe('admin blog categories', () => {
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

  it('shows the two-level tree with counts, hidden states and the tab row', async () => {
    serve();
    show();
    await screen.findByText('Recipes');
    const items = screen.getAllByRole('listitem').filter((li) => li.dataset.categoryId);
    expect(items.map((li) => [li.dataset.categoryId, li.dataset.depth])).toEqual([
      [id(1), '0'],
      [id(2), '1'],
      [id(3), '1'],
      [id(4), '0'],
    ]);
    // A top category counts its subcategories; a subcategory its own posts.
    expect(
      within(rowOf('Recipes')).getByText(/24 live · 31 in all · 2 subcategories/u),
    ).toBeTruthy();
    expect(within(rowOf('Ramadan')).getByText('6 live · 8 in all')).toBeTruthy();
    expect(within(rowOf('Quick dinners')).getByText('Hidden by Recipes')).toBeTruthy();
    expect(within(rowOf('Recipes')).getByText('Hidden')).toBeTruthy();
    expect(screen.getByText('/blog/category/quick-dinners')).toBeTruthy();
    expect(screen.queryByText('Old news')).toBeNull();
    expect(screen.getByRole('link', { name: 'Posts' }).getAttribute('href')).toBe('/content/blog');
    expect(screen.getByRole('link', { name: 'Tags' }).getAttribute('href')).toBe(
      '/content/blog/taxonomy?tab=tags',
    );
    expect(screen.getByText(/Drag to reorder · 4 categories/u)).toBeTruthy();
  });

  it('offers no change to a reader', async () => {
    serve();
    show(false);
    await screen.findByText('Recipes');
    expect(screen.queryByRole('button', { name: 'Add category' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Actions for/u })).toBeNull();
    expect(
      screen.getByRole<HTMLButtonElement>('switch', { name: 'Shown on site: News' }).disabled,
    ).toBe(true);
    expect(screen.getByText(/read the categories but not change/u)).toBeTruthy();
  });

  it('filters by chip and search, and turns dragging off meanwhile', async () => {
    serve();
    show();
    await screen.findByText('Recipes');
    fireEvent.click(screen.getByRole('radio', { name: 'Archived (1)' }));
    expect(await screen.findByText('Old news')).toBeTruthy();
    expect(screen.queryByText('Ramadan')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Hidden (2)' }));
    expect(await screen.findByText('Quick dinners')).toBeTruthy();
    expect(screen.queryByText('News')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'All (4)' }));
    fireEvent.change(screen.getByLabelText('Search categories'), { target: { value: 'rama' } });
    expect(await screen.findByText(/Clear the search to reorder · 1 category/u)).toBeTruthy();
  });

  it('saves the row toggle at once and puts it back with Undo', async () => {
    serve();
    show();
    fireEvent.click(await screen.findByRole('switch', { name: 'Shown on site: News' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]!.slice(0, 4)).toEqual([
      'PUT',
      `blog/admin/taxonomy/categories/${id(4)}/shown`,
      { shown: false },
      'csrf-1',
    ]);
    expect(await screen.findByText('News is hidden from the site.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[1]!.slice(0, 3)).toEqual([
      'PUT',
      `blog/admin/taxonomy/categories/${id(4)}/shown`,
      { shown: true },
    ]);
  });

  it('moves a row down from its menu and announces the new place', async () => {
    serve(taxonomy, (_method, path) =>
      path.endsWith('/reorder') ? ok({ categories: taxonomy.categories }) : ok({}),
    );
    show();
    await screen.findByText('Recipes');
    await pick('Quick dinners', 'Move down');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]!.slice(0, 3)).toEqual([
      'POST',
      'blog/admin/taxonomy/categories/reorder',
      { parentId: id(1), ids: [id(3), id(2)] },
    ]);
    expect(
      await screen.findByText('Quick dinners moved under Recipes, position 2 of 2'),
    ).toBeTruthy();
    // Move up is off for the first row of its level.
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Recipes' }));
    expect(
      (await screen.findByRole('menuitem', { name: 'Move up' })).getAttribute('aria-disabled'),
    ).toBe('true');
  });

  it('moves a category under another with Move under…, and keeps one with subcategories on top', async () => {
    serve(taxonomy, () => ok({ categories: taxonomy.categories }));
    show();
    await screen.findByText('Recipes');
    await pick('News', 'Move under…');
    fireEvent.click(screen.getByRole('radio', { name: 'Recipes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]![2]).toEqual({ parentId: id(1), ids: [id(2), id(3), id(4)] });
    await pick('Recipes', 'Move under…');
    expect(screen.getByText(/stays at the top level/u)).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'News' }).disabled).toBe(true);
  });

  it('reads the list again when another admin changed it meanwhile', async () => {
    serve(taxonomy, () => failed(409, 'conflict.stale'));
    show();
    await screen.findByText('Recipes');
    await pick('News', 'Move up');
    expect(await screen.findByText(/Someone else changed the categories/u)).toBeTruthy();
    expect(reads()).toHaveLength(2);
  });

  it('opens a row in the side panel and saves the changed fields', async () => {
    serve(taxonomy, (_method, _path, body) =>
      ok({ ...ramadan, names: (body as { names: Record<string, string> }).names }),
    );
    show();
    fireEvent.click(await screen.findByRole('button', { name: /^Ramadan/u }));
    const panel = await screen.findByRole('region', { name: 'Ramadan' });
    expect(within(panel).getByRole('tab', { name: 'Details' })).toBeTruthy();
    expect(within(panel).getByRole('tab', { name: 'Search (SEO)' })).toBeTruthy();
    expect(within(panel).getByLabelText('Parent')).toHaveProperty('value', id(1));
    fireEvent.change(within(panel).getByLabelText('Name (en-AU)'), {
      target: { value: 'Ramadan recipes' },
    });
    fireEvent.change(within(panel).getByLabelText(/Description \(en-AU\)/u), {
      target: { value: 'Iftar and suhoor' },
    });
    fireEvent.change(within(panel).getByLabelText('Parent'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]!.slice(0, 3)).toEqual([
      'PUT',
      `blog/admin/taxonomy/categories/${id(3)}`,
      {
        names: { 'en-AU': 'Ramadan recipes' },
        texts: {
          'en-AU': { description: 'Iftar and suhoor', seoTitle: null, seoDescription: null },
        },
        parentId: null,
      },
    ]);
    expect(await screen.findByText('Ramadan recipes saved.')).toBeTruthy();
  });

  it('never sends back a row switch or a move made while the panel is open', async () => {
    let data = taxonomy;
    const change = (over: Partial<BlogCategory>) => {
      data = {
        ...data,
        categories: data.categories.map((each) =>
          each.id === id(3) ? { ...each, ...over } : each,
        ),
      };
    };
    call.mockImplementation((method: string, path: string) => {
      if (method === 'GET') return Promise.resolve(ok(data));
      if (path.endsWith('/shown')) change({ shown: false, shownOnSite: false });
      if (path.endsWith('/reorder')) change({ parentId: null });
      if (method === 'PUT' && path === `blog/admin/taxonomy/categories/${id(3)}`) {
        return Promise.resolve(ok({ ...data.categories.find((each) => each.id === id(3))! }));
      }
      return Promise.resolve(ok({}));
    });
    show();
    fireEvent.click(await screen.findByRole('button', { name: /^Ramadan/u }));
    const panel = await screen.findByRole('region', { name: 'Ramadan' });
    fireEvent.change(within(panel).getByLabelText('Name (en-AU)'), {
      target: { value: 'Ramadan 2' },
    });
    fireEvent.click(screen.getByRole('switch', { name: 'Shown on site: Ramadan' }));
    await waitFor(() =>
      expect(
        within(panel).getByRole('switch', { name: 'Shown on site' }).getAttribute('aria-checked'),
      ).toBe('false'),
    );
    await pick('Ramadan', 'Move under…');
    fireEvent.click(await screen.findByRole('radio', { name: 'Top level' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(within(panel).getByLabelText('Parent')).toHaveProperty('value', ''));
    expect(within(panel).getByLabelText('Name (en-AU)')).toHaveProperty('value', 'Ramadan 2');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(writes()).toHaveLength(3));
    expect(writes()[2]!.slice(0, 3)).toEqual([
      'PUT',
      `blog/admin/taxonomy/categories/${id(3)}`,
      { names: { 'en-AU': 'Ramadan 2' } },
    ]);
  });

  it('makes the page behind the full-screen panel inert on a phone', async () => {
    const phone = { matches: false, addEventListener() {}, removeEventListener() {} };
    window.matchMedia = (() => phone) as unknown as typeof window.matchMedia;
    try {
      serve();
      show();
      fireEvent.click(await screen.findByRole('button', { name: /^Ramadan/u }));
      const panel = await screen.findByRole('dialog', { name: 'Ramadan' });
      const list = screen.getByRole('list', { name: 'Categories' }).closest('section')!;
      expect(list.inert).toBe(true);
      fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(list.inert).toBe(false));
    } finally {
      // @ts-expect-error -- jsdom has no matchMedia; the other tests run as on a desktop.
      delete window.matchMedia;
    }
  });

  it('closes a new category with nothing typed without asking, also with Discard', async () => {
    serve();
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Add category' }));
    const panel = await screen.findByRole('region', { name: 'New category' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'New category' })).toBeNull());
    expect(screen.queryByText('Leave without saving?')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add category' }));
    const again = await screen.findByRole('region', { name: 'New category' });
    fireEvent.change(within(again).getByLabelText('Name (en-AU)'), { target: { value: 'Eid' } });
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'New category' })).toBeNull());
    expect(screen.queryByText('Leave without saving?')).toBeNull();
    expect(writes()).toHaveLength(0);
  });

  it('asks before leaving unsaved changes for another row', async () => {
    serve();
    show();
    fireEvent.click(await screen.findByRole('button', { name: /^Ramadan/u }));
    const panel = await screen.findByRole('region', { name: 'Ramadan' });
    fireEvent.change(within(panel).getByLabelText('Name (en-AU)'), {
      target: { value: 'Ramadan 2' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^News/u }));
    expect(await screen.findByText('Leave without saving?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stay' }));
    expect(screen.getByRole('region', { name: 'Ramadan 2' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^News/u }));
    fireEvent.click(await screen.findByRole('button', { name: 'Leave' }));
    expect(await screen.findByRole('region', { name: 'News' })).toBeTruthy();
  });

  it('adds a category whose address follows its name, and shows a taken address', async () => {
    serve(taxonomy, () => failed(409, 'blog.category-slug-taken'));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Add category' }));
    const panel = await screen.findByRole('region', { name: 'New category' });
    fireEvent.change(within(panel).getByLabelText('Name (en-AU)'), {
      target: { value: 'Eid treats' },
    });
    expect(within(panel).getByLabelText('Web address')).toHaveProperty('value', 'eid-treats');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]!.slice(0, 3)).toEqual([
      'POST',
      'blog/admin/taxonomy/categories',
      {
        names: { 'en-AU': 'Eid treats' },
        texts: { 'en-AU': { description: null, seoTitle: null, seoDescription: null } },
        slug: 'eid-treats',
        shown: true,
        coverImageId: null,
      },
    ]);
    expect((await within(panel).findAllByText(/already used by another category/u)).length).toBe(2);
  });

  it('shows a blocked word at its field in the SEO tab', async () => {
    serve(taxonomy, () =>
      failed(400, 'validation.failed', {
        fields: [{ path: 'texts.en-AU.seoTitle', code: 'blocked-term' }],
      }),
    );
    show();
    fireEvent.click(await screen.findByRole('button', { name: /^News/u }));
    const panel = await screen.findByRole('region', { name: 'News' });
    fireEvent.click(within(panel).getByRole('tab', { name: 'Search (SEO)' }));
    fireEvent.change(within(panel).getByLabelText(/Search title \(en-AU\)/u), {
      target: { value: 'Bad word' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await within(panel).findByText(/word that isn't allowed/u)).toBeTruthy();
  });

  it('stops page texts in a language without its name', async () => {
    serve();
    show();
    fireEvent.click(await screen.findByRole('button', { name: /^News/u }));
    const panel = await screen.findByRole('region', { name: 'News' });
    fireEvent.change(within(panel).getByLabelText('Language'), { target: { value: 'ms-MY' } });
    fireEvent.change(within(panel).getByLabelText(/Description \(ms-MY\)/u), {
      target: { value: 'Berita' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await within(panel).findByText(/Give the name in this language too/u)).toBeTruthy();
    expect(writes()).toHaveLength(0);
  });

  it('merges a category into another and says what happens', async () => {
    serve(taxonomy, () => ok(news));
    show();
    await screen.findByText('Recipes');
    await pick('Ramadan', 'Merge into…');
    expect(screen.getByText(/Its names, description and image stay with it/u)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Merge into'), { target: { value: id(4) } });
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]!.slice(0, 3)).toEqual([
      'POST',
      'blog/admin/taxonomy/categories/merge',
      { targetId: id(4), sourceIds: [id(3)] },
    ]);
    expect(await screen.findByText('Ramadan merged into News.')).toBeTruthy();
  });

  it('keeps Archive off while a category has subcategories, and archives one without', async () => {
    serve();
    show();
    await screen.findByText('Recipes');
    await pick('Recipes', 'Archive…');
    expect(screen.getByText(/First move, merge or archive its 2 subcategories/u)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Archive' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await pick('News', 'Archive…');
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]!.slice(0, 2)).toEqual([
      'POST',
      `blog/admin/taxonomy/categories/${id(4)}/archive`,
    ]);
    expect(await screen.findByText('News archived.')).toBeTruthy();
  });

  it('undoes a merge and says that drafts saved meanwhile stay on the target', async () => {
    serve(taxonomy, () =>
      ok({ category: merged, draftsSavedSinceMerge: 2, movedToTopLevel: false }),
    );
    show();
    await screen.findByText('Recipes');
    fireEvent.click(screen.getByRole('radio', { name: 'Merged (1)' }));
    expect(await screen.findByText('Merged into News')).toBeTruthy();
    await pick('Halal guide', 'Undo merge…');
    fireEvent.click(screen.getByRole('button', { name: 'Undo merge' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]!.slice(0, 2)).toEqual([
      'POST',
      `blog/admin/taxonomy/categories/${id(6)}/unmerge`,
    ]);
    expect(await screen.findByText(/2 drafts were saved with the other category/u)).toBeTruthy();
  });

  it('restores an archived category and deletes only one that no post used', async () => {
    serve(taxonomy, () => ok({ category: old, movedToTopLevel: false }));
    show();
    await screen.findByText('Recipes');
    fireEvent.click(screen.getByRole('radio', { name: 'Archived (1)' }));
    await pick('Old news', 'Restore');
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]!.slice(0, 2)).toEqual([
      'POST',
      `blog/admin/taxonomy/categories/${id(5)}/restore`,
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Old news' }));
    expect(
      (await screen.findByRole('menuitem', { name: /Delete…/u })).getAttribute('aria-disabled'),
    ).toBe('true');
  });

  it('deletes an unused category after the typed name', async () => {
    serve();
    show();
    await screen.findByText('Recipes');
    await pick('News', 'Delete…');
    fireEvent.change(screen.getByLabelText('Type the name to confirm'), {
      target: { value: 'News' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]!.slice(0, 2)).toEqual(['DELETE', `blog/admin/taxonomy/categories/${id(4)}`]);
  });

  it('cannot add a category when the Market has no blog language settings', async () => {
    serve({ ...taxonomy, locales: null });
    show();
    expect(await screen.findByText(/no language settings/u)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add category' }).hasAttribute('disabled')).toBe(
      true,
    );
  });

  it('shows a retry when the lists cannot be loaded', async () => {
    call.mockResolvedValue(failed(500, 'x'));
    show();
    expect(await screen.findByText(/could not be loaded/u)).toBeTruthy();
  });
});

describe('admin blog tags tab', () => {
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

  it('adds a tag, with the address left to the server', async () => {
    serve();
    show(true, 'tags');
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: ' Slow cooker ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]!.slice(0, 3)).toEqual([
      'POST',
      'blog/admin/taxonomy/tags',
      { name: 'Slow cooker' },
    ]);
  });

  it('deletes a tag after the question, and says when a post uses it', async () => {
    serve(taxonomy, () => failed(409, 'blog.tag-in-use'));
    show(true, 'tags');
    await pick('Eid', 'Delete…');
    fireEvent.change(screen.getByLabelText('Type the name to confirm'), {
      target: { value: 'Eid' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText(/A post uses this tag/u)).toBeTruthy();
    expect(writes()[0]!.slice(0, 2)).toEqual(['DELETE', `blog/admin/taxonomy/tags/${id(9)}`]);
  });

  it('refuses a bad tag address before any call', async () => {
    serve();
    show(true, 'tags');
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Eid 2' } });
    fireEvent.change(screen.getByLabelText(/Web address/u), { target: { value: 'Bad Slug' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));
    expect(await screen.findByText(/single hyphens/u)).toBeTruthy();
    expect(writes()).toHaveLength(0);
  });
});
