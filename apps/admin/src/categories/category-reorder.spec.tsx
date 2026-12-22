// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { callApi, type ApiResult } from '../api/client.ts';
import { CategoriesView } from './categories-view.tsx';
import type { CategoryRow, DetailBody, TreeBody } from './types.ts';

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const row = (
  n: number,
  parent: number | null,
  depth: number,
  name: string,
  over: Partial<CategoryRow> = {},
): CategoryRow => ({
  id: id(n),
  parentId: parent === null ? null : id(parent),
  slug: `c-${n}`,
  status: 'active',
  mergedIntoId: null,
  names: [{ locale: 'en', name }],
  depth,
  position: n,
  version: 3,
  counts: { liveProducts: 0, liveProductsDirect: 0, offers: 0 },
  featureSetId: null,
  featureSetCode: null,
  featureSetFromCategoryId: null,
  inherited: false,
  ...over,
});
const tree = (): TreeBody => ({
  treeVersion: 7,
  defaultLocale: 'en',
  supportedLocales: ['en', 'fa'],
  requiredLocales: ['en'],
  maxDepth: 2,
  complete: true,
  categories: [
    row(1, null, 0, 'Pantry'),
    row(2, 1, 1, 'Rice', {
      names: [
        { locale: 'en', name: 'Rice' },
        { locale: 'fa', name: 'برنج' },
      ],
    }),
    row(3, 1, 1, 'Oils', { status: 'hidden' }),
    row(4, null, 0, 'Drinks'),
  ],
  actions: {},
});
const detail = (r: CategoryRow): DetailBody => ({
  category: r,
  path: [{ id: r.id, slug: r.slug, name: r.names[0]?.name ?? null }],
  requiredLocales: ['en'],
  missingLocales: [],
  revisions: [],
  complete: true,
  actions: {
    'platform-category.move': { allowed: true },
    'platform-category.merge': { allowed: true },
    'platform-category.archive': { allowed: true },
  },
  details: {
    texts: r.names.map((entry) => ({
      locale: entry.locale,
      name: entry.name,
      shortDescription: null,
      keywords: [],
    })),
    seo: { title: null, description: null, noindex: false },
    showInMenu: true,
    imageId: null,
    hiddenById: null,
  },
  treeVersion: 7,
});
const impact = () => ({
  products: 0,
  directProducts: 0,
  offers: 0,
  listedOffers: 0,
  offersWithActiveTag: 0,
  descendants: 0,
  complete: true,
});
const ok = (body: unknown): ApiResult<unknown> => ({ ok: true, status: 200, body });
const written = {
  category: { id: id(2), slug: 'c-2', status: 'active', version: 4, revisionNo: 2, treeVersion: 8 },
};

/** Serves the tree and the detail of any category; writes answer `writeAnswer`. */
function serve(
  writeAnswer: ApiResult<unknown> = ok(written),
  review?: { reviewed: boolean; risk: string },
) {
  call.mockImplementation((method: string, path: string) => {
    if (method !== 'GET') return Promise.resolve(writeAnswer);
    if (path === 'catalog/admin/categories')
      return Promise.resolve(ok(review === undefined ? tree() : { ...tree(), review }));
    if (path.includes('/impact?')) return Promise.resolve(ok(impact()));
    const found = tree().categories.find((c) => path === `catalog/admin/categories/${c.id}`);
    return Promise.resolve(
      found === undefined
        ? ok(null)
        : ok(review === undefined ? detail(found) : { ...detail(found), review }),
    );
  });
}
const writes = () => call.mock.calls.filter(([method]) => method !== 'GET');

const view = (ui: React.ReactElement) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );

/** An action of the summary's More menu, found by the start of its words. */
async function more(name: RegExp) {
  fireEvent.click(await screen.findByRole('button', { name: /^More actions for/ }));
  fireEvent.click(await screen.findByRole('menuitem', { name }));
}
async function pick(name: string) {
  const items = await screen.findAllByRole('treeitem');
  fireEvent.click(items.find((el) => el.textContent?.includes(name))!);
  await screen.findByRole('heading', { name });
}
const rowOf = async (name: string) =>
  (await screen.findAllByRole('treeitem')).find((el) => el.textContent?.includes(name))!;

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  window.sessionStorage.clear();
  call.mockReset();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
  });
});
afterEach(cleanup);

describe('category tree: reorder by keyboard and Undo (editor PR 5)', () => {
  it('moves the row one place with Alt + Down, and does nothing at the edge', async () => {
    serve();
    view(<CategoriesView canEdit canRestructure csrfToken="tok" />);
    const rice = await rowOf('Rice');
    rice.focus();
    fireEvent.keyDown(rice, { key: 'ArrowUp', altKey: true });
    expect(writes()).toHaveLength(0);
    fireEvent.keyDown(rice, { key: 'ArrowDown', altKey: true });
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      'POST',
      `catalog/admin/categories/${id(2)}/reorder`,
      { direction: 'down', treeVersion: 7 },
      'tok',
    ]);
    expect(await screen.findByText('Moved down.')).toBeTruthy();
  });

  it('puts the category back with Undo, by its old place, and says so', async () => {
    serve();
    view(<CategoriesView canEdit canRestructure csrfToken="tok" />);
    const rice = await rowOf('Rice');
    fireEvent.keyDown(rice, { key: 'ArrowDown', altKey: true });
    const undo = await screen.findByRole('button', { name: 'Undo moving Rice' });
    fireEvent.click(undo);
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[1]).toEqual([
      'POST',
      `catalog/admin/categories/${id(2)}/reorder`,
      { index: 0, treeVersion: 7 },
      'tok',
    ]);
    expect(await screen.findByText('Move undone.')).toBeTruthy();
    // An undone move is not offered for Undo again.
    expect(screen.queryByRole('button', { name: /^Undo/ })).toBeNull();
  });

  it('asks for a note before a reviewed Undo, like any reorder', async () => {
    serve(ok(written), { reviewed: true, risk: 'medium' });
    view(<CategoriesView canEdit canRestructure csrfToken="tok" />);
    const rice = await rowOf('Rice');
    fireEvent.keyDown(rice, { key: 'ArrowDown', altKey: true });
    const first = await screen.findByRole('dialog');
    expect(writes()).toHaveLength(0);
    fireEvent.change(within(first).getByLabelText('Note for reviewers'), {
      target: { value: 'Rice after oils' },
    });
    fireEvent.click(within(first).getByRole('button', { name: 'Move down' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo moving Rice' }));
    const second = await screen.findByRole('dialog');
    fireEvent.change(within(second).getByLabelText('Note for reviewers'), {
      target: { value: 'Changed my mind' },
    });
    fireEvent.click(within(second).getByRole('button', { name: 'Change order' }));
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[1]![2]).toEqual({ index: 0, treeVersion: 7, note: 'Changed my mind' });
  });

  it('offers a drag handle on a row that can be moved, for the pointer only', async () => {
    serve();
    view(<CategoriesView canEdit canRestructure csrfToken="tok" />);
    await pick('Rice');
    const handle = document.querySelector('[data-row-id="' + id(2) + '"] [data-drag-handle]');
    expect(handle).not.toBeNull();
    // The keyboard has Alt + arrow and the row menu, so the handle is not a tab stop.
    expect(handle?.getAttribute('tabindex')).toBe('-1');
    expect(handle?.getAttribute('aria-hidden')).toBe('true');
  });

  it('has no drag handle for a reader, and none while a filter lists part of a level', async () => {
    serve();
    const first = view(<CategoriesView canEdit={false} csrfToken="tok" />);
    await screen.findAllByRole('treeitem');
    expect(document.querySelector('[data-drag-handle]')).toBeNull();
    first.unmount();
    serve();
    view(<CategoriesView canEdit canRestructure csrfToken="tok" />);
    await screen.findAllByRole('treeitem');
    fireEvent.change(within(screen.getByRole('search')).getByRole('searchbox'), {
      target: { value: 'Rice' },
    });
    await waitFor(() => expect(screen.getAllByRole('treeitem').length).toBeLessThan(4));
    expect(document.querySelector('[data-drag-handle]')).toBeNull();
  });
});

describe('Move and Merge dialogs (editor PR 5)', () => {
  it('lists the current parent and a target past the depth limit as off, with the reason', async () => {
    serve();
    view(<CategoriesView canEdit canRestructure csrfToken="tok" />);
    await pick('Rice');
    await more(/^Move to another parent…/);
    const dialog = screen.getByRole('dialog');
    const parent = within(dialog).getByRole('radio', { name: /Pantry/ });
    expect((parent as HTMLInputElement).disabled).toBe(true);
    expect(within(dialog).getByText(/Current parent/)).toBeTruthy();
    // Rice sits at level 2; under Oils (level 2) it would be level 3, over the Market's 2.
    const oils = within(dialog).getByRole('radio', { name: /Oils/ });
    expect((oils as HTMLInputElement).disabled).toBe(true);
    expect(within(dialog).getByText(/at most 2 levels deep/)).toBeTruthy();
    expect(within(dialog).getByRole<HTMLInputElement>('radio', { name: /Drinks/ }).disabled).toBe(
      false,
    );
  });

  it('shows the path before and after a move, and names both categories in a merge', async () => {
    serve();
    view(<CategoriesView canEdit canRestructure csrfToken="tok" />);
    await pick('Rice');
    await more(/^Move to another parent…/);
    let dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: /Drinks/ }));
    const path = within(dialog).getByTestId('restructure-path');
    expect(path.textContent).toContain('Pantry › Rice');
    expect(path.textContent).toContain('Drinks › Rice');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await more(/^Merge into another category…/);
    dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: /Drinks/ }));
    expect(within(dialog).getByRole('heading', { name: 'Merge Rice into Drinks' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Merge Rice into Drinks' })).toBeTruthy();
  });

  it('asks before closing a dialog with a reason typed, and not for an untouched one', async () => {
    serve();
    view(<CategoriesView canEdit canRestructure csrfToken="tok" />);
    await pick('Rice');
    await more(/^Archive…/);
    let dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await more(/^Archive…/);
    dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Reason'), {
      target: { value: 'No longer sold' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    const ask = await screen.findByText('Discard what you wrote?');
    expect(ask).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(within(dialog).getByLabelText<HTMLTextAreaElement>('Reason').value).toBe(
      'No longer sold',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(screen.queryByText('Discard what you wrote?')).toBeNull());
    expect(writes()).toHaveLength(0);
  });

  it('links to the result in the completion message', async () => {
    serve();
    view(<CategoriesView canEdit canRestructure csrfToken="tok" />);
    await pick('Rice');
    await more(/^Merge into another category…/);
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: /Drinks/ }));
    fireEvent.change(within(dialog).getByLabelText('Reason'), {
      target: { value: 'Same thing twice' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Merge Rice into Drinks' }));
    const link = await screen.findByRole('link', { name: 'Open Drinks' });
    expect(link.getAttribute('href')).toBe(`/catalog/categories/${id(4)}`);
  });

  it('shows what only the server knows as a blocker before the reason is written', async () => {
    call.mockImplementation((method: string, path: string) => {
      if (method !== 'GET') return Promise.resolve(ok(written));
      if (path === 'catalog/admin/categories') return Promise.resolve(ok(tree()));
      if (path.includes('/impact'))
        return Promise.resolve(
          ok({
            products: 0,
            directProducts: 0,
            offers: 0,
            listedOffers: 0,
            offersWithActiveTag: 0,
            descendants: 0,
            complete: true,
            blockers: [
              { code: 'category.referenced-by-policy', details: { typeCodes: ['halal'] } },
            ],
          }),
        );
      const found = tree().categories.find((c) => path === `catalog/admin/categories/${c.id}`);
      return Promise.resolve(found === undefined ? ok(null) : ok(detail(found)));
    });
    view(<CategoriesView canEdit canRestructure csrfToken="tok" />);
    await pick('Rice');
    await more(/^Archive…/);
    const dialog = screen.getByRole('dialog');
    expect(
      await within(dialog).findByText(/Certificate rules for halal use this category/),
    ).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Reason'), {
      target: { value: 'No longer sold' },
    });
    expect(
      within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Archive' }).disabled ||
        within(dialog).getByRole('button', { name: 'Archive' }).getAttribute('aria-disabled') ===
          'true',
    ).toBe(true);
  });
});
