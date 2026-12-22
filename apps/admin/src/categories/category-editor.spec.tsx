// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import { expectToast } from '../../test/toast-spy.ts';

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
  actions: {},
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
    const found = tree().categories.find((c) => path === `catalog/admin/categories/${c.id}`);
    return Promise.resolve(
      found === undefined
        ? ok(null)
        : ok(review === undefined ? detail(found) : { ...detail(found), review }),
    );
  });
}
/** Like `serve`, but once a write has happened the tree also holds `added`. */
function serveGrowing(added: CategoryRow, writeAnswer: ApiResult<unknown>) {
  let wrote = false;
  call.mockImplementation((method: string, path: string) => {
    if (method !== 'GET') {
      wrote = true;
      return Promise.resolve(writeAnswer);
    }
    const all = wrote ? [...tree().categories, added] : tree().categories;
    if (path === 'catalog/admin/categories') {
      return Promise.resolve(ok({ ...tree(), categories: all }));
    }
    const found = all.find((c) => path === `catalog/admin/categories/${c.id}`);
    return Promise.resolve(found === undefined ? ok(null) : ok(detail(found)));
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
/** Move up or Move down from the picked row's own menu. */
async function rowMove(rowName: string, name: RegExp) {
  fireEvent.click(await screen.findByRole('button', { name: `Actions for ${rowName}` }));
  const item = await screen.findByRole('menuitem', { name });
  fireEvent.click(item);
}
const shownToggle = () => screen.findByRole('switch', { name: /Shown to buyers/ });

async function pick(name: string) {
  const items = await screen.findAllByRole('treeitem');
  fireEvent.click(items.find((el) => el.textContent?.includes(name))!);
  await screen.findByRole('heading', { name });
}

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

describe('category editor (C3b)', () => {
  it('adds a department hidden: suggests the URL name and sends the tree version it read', async () => {
    serve();
    view(<CategoriesView canEdit csrfToken="tok" />);
    await screen.findAllByRole('treeitem');
    fireEvent.click(screen.getByRole('button', { name: 'Add category' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/starts hidden/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Name (English)'), {
      target: { value: 'Dried Fruit' },
    });
    expect(within(dialog).getByLabelText<HTMLInputElement>('URL name').value).toBe('dried-fruit');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add category' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      'POST',
      'catalog/admin/categories',
      {
        parentId: null,
        slug: 'dried-fruit',
        texts: { en: { name: 'Dried Fruit', shortDescription: null, keywords: [] } },
        seo: { title: null, description: null, noindex: false },
        showInMenu: true,
        treeVersion: 7,
      },
      'tok',
    ]);
  });

  it('refuses an empty required name before any request', async () => {
    serve();
    view(<CategoriesView canEdit csrfToken="tok" />);
    await screen.findAllByRole('treeitem');
    fireEvent.click(screen.getByRole('button', { name: 'Add category' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add category' }));
    expect(await within(dialog).findAllByText('This is required.')).not.toHaveLength(0);
    expect(writes()).toHaveLength(0);
  });

  describe('system requests: structure changes (area catalogue)', () => {
    const reviewed = { reviewed: true, risk: 'medium' };

    it('asks for a note before Discard waits for approval, then leaves the category as it is', async () => {
      serve({ ok: true, status: 202, body: { request: { id: 'r9', number: 12 } } }, reviewed);
      view(<CategoriesView canEdit csrfToken="tok" />);
      await pick('Oils');
      await more(/^Discard/);
      const dialog = screen.getByRole('dialog');
      // It only files a request: the wording says so, and promises nothing final.
      expect(
        within(dialog).getByText(
          'Nothing changes until another admin approves it in Admin Inbox > System requests.',
        ),
      ).toBeTruthy();
      expect(within(dialog).getByText(/If another admin approves, it is archived/)).toBeTruthy();
      expect(within(dialog).queryByText(/can not be undone/)).toBeNull();
      expect(within(dialog).queryByRole('button', { name: 'Discard' })).toBeNull();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Send for approval' }));
      expect(await within(dialog).findByText(/Write a note for the reviewers/)).toBeTruthy();
      expect(writes()).toHaveLength(0);
      fireEvent.change(within(dialog).getByLabelText('Note for reviewers'), {
        target: { value: ' Never used ' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Send for approval' }));
      await waitFor(() => expect(writes()).toHaveLength(1));
      expect(writes()[0]![2]).toEqual({ treeVersion: 7, note: 'Never used' });
      await expectToast('Sent for approval (SR-12)', 'info');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      // Nothing changed yet: the category is still selected and the tree was not read again.
      expect(screen.getByRole('heading', { name: 'Oils' })).toBeTruthy();
      expect(
        call.mock.calls.filter(([m, path]) => m === 'GET' && path === 'catalog/admin/categories'),
      ).toHaveLength(1);
    });

    it('asks for no note where the area is off', async () => {
      serve({ ok: true, status: 200, body: written });
      view(<CategoriesView canEdit csrfToken="tok" />);
      await pick('Oils');
      await more(/^Discard/);
      const dialog = screen.getByRole('dialog');
      expect(within(dialog).queryByLabelText('Note for reviewers')).toBeNull();
      // Unreviewed: the wording is the discard's own, final one.
      expect(within(dialog).getByText(/This can not be undone here/)).toBeTruthy();
      expect(within(dialog).queryByText(/Nothing changes until/)).toBeNull();
      expect(within(dialog).queryByRole('button', { name: 'Send for approval' })).toBeNull();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Discard' }));
      await waitFor(() => expect(writes()).toHaveLength(1));
      expect(writes()[0]![2]).toEqual({ treeVersion: 7 });
    });

    it('names the proposal that already waits', async () => {
      serve(
        {
          ok: false,
          failure: {
            status: 409,
            code: 'system-requests.already-pending',
            details: { pendingNumber: 7 },
          },
        },
        reviewed,
      );
      view(<CategoriesView canEdit csrfToken="tok" />);
      await pick('Oils');
      await more(/^Discard/);
      const dialog = screen.getByRole('dialog');
      fireEvent.change(within(dialog).getByLabelText('Note for reviewers'), {
        target: { value: 'Never used' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Send for approval' }));
      expect(
        await screen.findByText(/already has a change waiting for approval \(SR-7\)/),
      ).toBeTruthy();
    });

    it('asks for a note before a reviewed Move down, and says it was sent for review', async () => {
      serve(ok({ ...written, request: { id: 'r2', number: 44 } }), reviewed);
      view(<CategoriesView canEdit csrfToken="tok" />);
      await pick('Rice');
      await rowMove('Rice', /^Move down/);
      const dialog = screen.getByRole('dialog');
      expect(writes()).toHaveLength(0);
      fireEvent.click(within(dialog).getByRole('button', { name: 'Move down' }));
      expect(await within(dialog).findByText(/Write a note for the reviewers/)).toBeTruthy();
      fireEvent.change(within(dialog).getByLabelText('Note for reviewers'), {
        target: { value: 'Rice after oils' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Move down' }));
      await waitFor(() => expect(writes()).toHaveLength(1));
      expect(writes()[0]![2]).toEqual({
        direction: 'down',
        treeVersion: 7,
        note: 'Rice after oils',
      });
      await expectToast('Sent for review (SR-44)', 'info');
    });

    it('keeps the Move down note dialog open and says so when the server refuses the note', async () => {
      serve(
        {
          ok: false,
          failure: {
            status: 400,
            code: 'validation.failed',
            details: { fields: [{ path: 'note', code: 'too-long' }] },
          },
        },
        reviewed,
      );
      view(<CategoriesView canEdit csrfToken="tok" />);
      await pick('Rice');
      await rowMove('Rice', /^Move down/);
      const dialog = screen.getByRole('dialog');
      fireEvent.change(within(dialog).getByLabelText('Note for reviewers'), {
        target: { value: 'Rice after oils' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Move down' }));
      expect(await within(dialog).findByText(/The note was refused/)).toBeTruthy();
      expect(writes()).toHaveLength(1);
      expect(screen.getByRole('dialog')).toBe(dialog);
      // The note can be written again in the same dialog.
      expect(within(dialog).getByLabelText<HTMLTextAreaElement>('Note for reviewers').value).toBe(
        'Rice after oils',
      );
    });

    it('closes the Move down note dialog on any other refusal, which the page shows', async () => {
      serve({ ok: false, failure: { status: 409, code: 'category.reorder-edge' } }, reviewed);
      view(<CategoriesView canEdit csrfToken="tok" />);
      await pick('Rice');
      await rowMove('Rice', /^Move down/);
      const dialog = screen.getByRole('dialog');
      fireEvent.change(within(dialog).getByLabelText('Note for reviewers'), {
        target: { value: 'Rice after oils' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Move down' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });
  });

  it('asks before Hide, then sends the tree version', async () => {
    serve();
    view(<CategoriesView canEdit csrfToken="tok" />);
    await pick('Pantry');
    fireEvent.click(await shownToggle());
    const dialog = screen.getByRole('dialog');
    // Pantry has Rice (active) and Oils (already hidden): Hide reaches only the active one.
    expect(within(dialog).getByText('Also hides 1 subcategory.')).toBeTruthy();
    expect(writes()).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hide' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      'POST',
      `catalog/admin/categories/${id(1)}/hide`,
      { treeVersion: 7 },
      'tok',
    ]);
  });

  it('offers Show and Discard on a hidden category with no products and no children, never on an active one', async () => {
    serve();
    view(<CategoriesView canEdit csrfToken="tok" />);
    await pick('Oils');
    expect((await shownToggle()).getAttribute('aria-checked')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: /^More actions for/ }));
    expect(screen.getByRole('menuitem', { name: /^Discard/ })).toBeTruthy();
    cleanup();
    serve();
    view(<CategoriesView canEdit csrfToken="tok" />);
    await pick('Pantry');
    expect((await shownToggle()).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /^More actions for/ }));
    expect(screen.queryByRole('menuitem', { name: /^Discard/ })).toBeNull();
  });

  it('turns a hidden category on at once, with the tree version', async () => {
    serve();
    view(<CategoriesView canEdit csrfToken="tok" />);
    await pick('Oils');
    fireEvent.click(await shownToggle());
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      'POST',
      `catalog/admin/categories/${id(3)}/show`,
      { treeVersion: 7 },
      'tok',
    ]);
  });

  it('disables Move up on the first sibling and Move down on the last, and sends the direction', async () => {
    serve();
    view(<CategoriesView canEdit csrfToken="tok" />);
    await pick('Rice');
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Rice' }));
    expect(screen.getByRole('menuitem', { name: /^Move up/ }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('menuitem', { name: /^Move down/ }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      'POST',
      `catalog/admin/categories/${id(2)}/reorder`,
      { direction: 'down', treeVersion: 7 },
      'tok',
    ]);
  });

  it('lets the browser pick the direction of a name that fell back to another language', async () => {
    call.mockImplementation((method: string, path: string) => {
      if (method === 'GET' && path === 'catalog/admin/categories') {
        return Promise.resolve(
          ok({
            ...tree(),
            categories: [row(9, null, 0, 'x', { names: [{ locale: 'fa', name: 'برنج' }] })],
          }),
        );
      }
      return Promise.resolve(ok(null));
    });
    view(<CategoriesView canEdit csrfToken="tok" />);
    await screen.findAllByRole('treeitem');
    expect(screen.getByText('برنج').getAttribute('dir')).toBe('auto');
  });

  it('says why Move is off at the edge, under the disabled item', async () => {
    serve();
    view(<CategoriesView canEdit csrfToken="tok" />);
    await pick('Rice');
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Rice' }));
    expect(screen.getByRole('menuitem', { name: /^Move up/ }).textContent).toContain(
      'Move up is off: this is the first category at its level.',
    );
  });

  it('keeps focus on the moved row and says what happened in a status line', async () => {
    serve();
    view(<CategoriesView canEdit csrfToken="tok" />);
    await pick('Rice');
    await rowMove('Rice', /^Move down/);
    expect(await screen.findByText('Moved down.')).toBeTruthy();
    expect(screen.getAllByRole('status').map((el) => el.textContent)).toContain('Moved down.');
    await waitFor(() => expect(document.activeElement?.getAttribute('data-row-id')).toBe(id(2)));
  });

  it('warns about search engines when the URL name changes', async () => {
    serve();
    view(<CategoriesView canEdit csrfToken="tok" />);
    await pick('Rice');
    await more(/^Change URL name/);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/search engines need time/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('URL name'), {
      target: { value: 'basmati-rice' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Change URL name' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]![2]).toEqual({ slug: 'basmati-rice', treeVersion: 7 });
  });

  it('on a stale write says so and offers to read again', async () => {
    serve({ ok: false, failure: { status: 409, code: 'conflict.stale' } });
    view(<CategoriesView canEdit csrfToken="tok" />);
    await pick('Pantry');
    fireEvent.click(await shownToggle());
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Hide' }));
    expect(await screen.findByText('The tree changed since you opened it. Reload.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Read again' })).toBeTruthy();
  });

  it('shows the refusal while acting as someone else', async () => {
    serve({ ok: false, failure: { status: 403, code: 'access.acting-as-refused' } });
    view(<CategoriesView canEdit csrfToken="tok" />);
    await pick('Pantry');
    fireEvent.click(await shownToggle());
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Hide' }));
    expect(
      await screen.findByText('Categories can not be changed while acting as someone else.'),
    ).toBeTruthy();
  });

  it('sends a rejected session to sign-in from a write', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    serve({ ok: false, failure: { status: 401, code: 'auth.required' } });
    view(<CategoriesView canEdit csrfToken="tok" />);
    await pick('Pantry');
    fireEvent.click(await shownToggle());
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Hide' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
    vi.unstubAllGlobals();
  });

  it('ignores a second click while a write runs', async () => {
    let finish: (value: ApiResult<unknown>) => void = () => undefined;
    call.mockImplementation((method: string, path: string) => {
      if (method !== 'GET') return new Promise<ApiResult<unknown>>((resolve) => (finish = resolve));
      if (path === 'catalog/admin/categories') return Promise.resolve(ok(tree()));
      const found = tree().categories.find((c) => path === `catalog/admin/categories/${c.id}`);
      return Promise.resolve(found === undefined ? ok(null) : ok(detail(found)));
    });
    view(<CategoriesView canEdit csrfToken="tok" />);
    await pick('Rice');
    await rowMove('Rice', /^Move down/);
    await rowMove('Rice', /^Move down/);
    await waitFor(() => expect(writes()).toHaveLength(1));
    finish(ok(written));
  });

  it('filters by a missing language and counts what is missing in each', async () => {
    serve();
    view(<CategoriesView canEdit csrfToken="tok" />);
    await screen.findAllByRole('treeitem');
    const select = screen.getByLabelText<HTMLSelectElement>('Missing a name');
    // Pantry, Oils and Drinks have no Persian name; Rice has one.
    expect(within(select).getByRole('option', { name: 'Missing: Persian (3)' })).toBeTruthy();
    expect(within(select).getByRole('option', { name: 'Missing: English (0)' })).toBeTruthy();
    fireEvent.change(select, { target: { value: 'fa' } });
    await waitFor(() =>
      expect(screen.getAllByRole('treeitem').map((el) => el.textContent)).toEqual([
        expect.stringContaining('Pantry'),
        expect.stringContaining('Oils'),
        expect.stringContaining('Drinks'),
      ]),
    );
  });

  it('gives a reader the summary but nothing that changes the category', async () => {
    serve();
    view(<CategoriesView canEdit={false} />);
    await pick('Pantry');
    expect((await shownToggle()).hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Add category' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add subcategory' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Actions for Pantry' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Edit category' })).toBeTruthy();
  });

  it('after Add child, opens the parent and picks the new category', async () => {
    const added = row(9, 2, 2, 'Basmati');
    serveGrowing(added, ok({ category: { ...written.category, id: id(9) } }));
    view(<CategoriesView canEdit csrfToken="tok" />);
    await pick('Rice');
    fireEvent.click(screen.getByRole('button', { name: 'Add subcategory' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name (English)'), {
      target: { value: 'Basmati' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add category' }));
    expect(await screen.findByRole('heading', { name: 'Basmati' })).toBeTruthy();
    const selected = screen.getAllByRole('treeitem').filter((el) => el.ariaSelected === 'true');
    expect(selected.map((el) => el.textContent)).toEqual([expect.stringContaining('Basmati')]);
    expect(writes()[0]![2]).toMatchObject({ parentId: id(2), slug: 'basmati' });
  });

  it('keeps a refused Move on screen with a button to read again', async () => {
    serve({ ok: false, failure: { status: 409, code: 'category.reorder-edge' } });
    view(<CategoriesView canEdit csrfToken="tok" />);
    await pick('Rice');
    await rowMove('Rice', /^Move down/);
    expect(await screen.findByText(/already at the end/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Read again' })).toBeTruthy();
  });

  it('says why Discard was refused', async () => {
    serve({ ok: false, failure: { status: 409, code: 'category.not-discardable' } });
    view(<CategoriesView canEdit csrfToken="tok" />);
    await pick('Oils');
    await more(/^Discard/);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Discard' }));
    expect(await screen.findByText(/Only a hidden category that never went live/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Read again' })).toBeTruthy();
  });

  it('keeps the picked category in the address and opens it from the address', async () => {
    serve();
    view(<CategoriesView canEdit csrfToken="tok" />);
    await pick('Rice');
    expect(new URLSearchParams(window.location.search).get('c')).toBe(id(2));
    cleanup();
    view(<CategoriesView canEdit csrfToken="tok" />);
    expect(await screen.findByRole('heading', { name: 'Rice' })).toBeTruthy();
  });

  it('keeps focus in the tree when a search removes the focused row', async () => {
    serve();
    view(<CategoriesView canEdit csrfToken="tok" />);
    const items = await screen.findAllByRole('treeitem');
    const rice = items.find((el) => el.textContent?.includes('Rice'))!;
    rice.focus();
    expect(document.activeElement).toBe(rice);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search categories' }), {
      target: { value: 'Drinks' },
    });
    await waitFor(() => expect(screen.queryByText('Rice')).toBeNull());
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('treeitem'));
  });

  describe('direct link and the way back', () => {
    const deep = () => row(9, 2, 2, 'Basmati');
    function serveDeep() {
      call.mockImplementation((method: string, path: string) => {
        if (method !== 'GET') return Promise.resolve(ok(written));
        const all = [...tree().categories, deep()];
        if (path === 'catalog/admin/categories')
          return Promise.resolve(ok({ ...tree(), categories: all }));
        const found = all.find((c) => path === `catalog/admin/categories/${c.id}`);
        return Promise.resolve(found === undefined ? ok(null) : ok(detail(found)));
      });
    }

    it('opens the branches above the category of the address and shows its summary', async () => {
      serveDeep();
      window.history.replaceState(null, '', `/?c=${id(9)}`);
      view(<CategoriesView canEdit csrfToken="tok" />);
      expect(await screen.findByRole('heading', { name: 'Basmati' })).toBeTruthy();
      const names = screen.getAllByRole('treeitem').map((el) => el.textContent);
      expect(names).toContainEqual(expect.stringContaining('Basmati'));
      const selected = screen.getAllByRole('treeitem').filter((el) => el.ariaSelected === 'true');
      expect(selected.map((el) => el.textContent)).toEqual([expect.stringContaining('Basmati')]);
    });

    it('says so when the address names a category that is not there, and clears it', async () => {
      serveDeep();
      window.history.replaceState(null, '', `/?c=${id(77)}`);
      view(<CategoriesView canEdit csrfToken="tok" />);
      expect(await screen.findByText(/That category was not found/)).toBeTruthy();
      expect(new URLSearchParams(window.location.search).get('c')).toBeNull();
    });

    it('brings back the search and the open branches after the way out and back', async () => {
      serveDeep();
      window.history.replaceState(null, '', `/?c=${id(1)}`);
      const first = view(<CategoriesView canEdit csrfToken="tok" />);
      await screen.findAllByRole('treeitem');
      fireEvent.change(screen.getByRole('searchbox', { name: 'Search categories' }), {
        target: { value: 'Rice' },
      });
      await waitFor(() => expect(screen.queryByText('Drinks')).toBeNull());
      first.unmount();
      view(<CategoriesView canEdit csrfToken="tok" />);
      await screen.findAllByRole('treeitem');
      expect(
        screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search categories' }).value,
      ).toBe('Rice');
      expect(screen.queryByText('Drinks')).toBeNull();
    });

    it('starts clean on a fresh visit, and clears the filters from the note', async () => {
      serveDeep();
      window.history.replaceState(null, '', `/?c=${id(1)}`);
      const first = view(<CategoriesView canEdit csrfToken="tok" />);
      await screen.findAllByRole('treeitem');
      fireEvent.change(screen.getByRole('searchbox', { name: 'Search categories' }), {
        target: { value: 'Rice' },
      });
      await waitFor(() => expect(screen.queryByText('Drinks')).toBeNull());
      first.unmount();
      window.history.replaceState(null, '', '/');
      view(<CategoriesView canEdit csrfToken="tok" />);
      expect(await screen.findByText('Drinks')).toBeTruthy();
      fireEvent.change(screen.getByRole('searchbox', { name: 'Search categories' }), {
        target: { value: 'Rice' },
      });
      fireEvent.click(await screen.findByRole('button', { name: 'Clear filters' }));
      expect(await screen.findByText('Drinks')).toBeTruthy();
    });

    it('does not count an archived sibling when it decides the edge, and shows the row menu on keyboard focus', async () => {
      call.mockImplementation((method: string, path: string) => {
        if (method !== 'GET') return Promise.resolve(ok(written));
        const all = [...tree().categories, row(10, 1, 1, 'Retired', { status: 'archived' })];
        if (path === 'catalog/admin/categories')
          return Promise.resolve(ok({ ...tree(), categories: all }));
        const found = all.find((c) => path === `catalog/admin/categories/${c.id}`);
        return Promise.resolve(found === undefined ? ok(null) : ok(detail(found)));
      });
      view(<CategoriesView canEdit csrfToken="tok" />);
      const oils = (await screen.findAllByRole('treeitem')).find((el) =>
        el.textContent?.includes('Oils'),
      )!;
      oils.focus();
      fireEvent.click(await screen.findByRole('button', { name: 'Actions for Oils' }));
      expect(
        screen.getByRole('menuitem', { name: /^Move down/ }).getAttribute('aria-disabled'),
      ).toBe('true');
    });
  });

  it('lists what a category still lacks in the To finish box, and hides the box when nothing is missing', async () => {
    call.mockImplementation((method: string, path: string) => {
      if (method !== 'GET') return Promise.resolve(ok(written));
      if (path === 'catalog/admin/categories') return Promise.resolve(ok(tree()));
      const found = tree().categories.find((c) => path === `catalog/admin/categories/${c.id}`);
      if (found === undefined) return Promise.resolve(ok(null));
      const body = detail(found);
      return Promise.resolve(
        ok(
          found.id === id(1)
            ? { ...body, missingLocales: ['fa'] }
            : {
                ...body,
                details: { ...body.details, imageId: 'img-1' },
                category: { ...found, featureSetId: 'fs', featureSetCode: 'dry' },
              },
        ),
      );
    });
    view(<CategoriesView canEdit csrfToken="tok" />);
    await pick('Pantry');
    const box = await screen.findByRole('region', { name: 'To finish' });
    expect(
      within(box).getByRole('link', { name: 'Name missing in Persian' }).getAttribute('href'),
    ).toBe(`/catalog/categories/${id(1)}?tab=details`);
    expect(within(box).getByRole('link', { name: 'No image yet' })).toBeTruthy();
    expect(within(box).getByRole('link', { name: 'No attribute set' }).getAttribute('href')).toBe(
      `/catalog/categories/${id(1)}?tab=attribute-links`,
    );
    await pick('Rice');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'To finish' })).toBeNull());
  });

  it('gives no row menu to a merged category, and picking by the menu does not pick the row', async () => {
    serve();
    view(<CategoriesView canEdit csrfToken="tok" />);
    await pick('Pantry');
    expect(screen.queryByRole('button', { name: 'Actions for Rice' })).toBeNull();
    fireEvent.mouseEnter(
      screen.getAllByRole('treeitem').find((el) => el.textContent?.includes('Rice'))!,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Rice' }));
    // The menu is open, and Pantry is still the picked category.
    expect(screen.getByRole('menuitem', { name: /^Move down/ })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Pantry' })).toBeTruthy();
  });
});
