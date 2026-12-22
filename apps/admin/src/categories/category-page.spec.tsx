// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import { expectToast } from '../../test/toast-spy.ts';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { callApi, type ApiResult } from '../api/client.ts';
import { CategoryPage } from './category-page.tsx';
import type { ActionAnswer, CategoryRow, DetailBody, TreeBody } from './types.ts';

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
let rows: CategoryRow[] = [];
const resetRows = () => {
  rows = [
    row(1, null, 0, 'Pantry'),
    row(2, 1, 1, 'Rice', { counts: { liveProducts: 5, liveProductsDirect: 2, offers: 9 } }),
    row(3, 1, 1, 'Oils', { status: 'hidden' }),
    row(4, 2, 2, 'Basmati'),
    row(5, 3, 2, 'Olive', { status: 'hidden' }),
    row(6, null, 0, 'Old', { status: 'merged', mergedIntoId: id(1) }),
  ];
};
const allowed: ActionAnswer = { allowed: true };
const actions: Record<string, ActionAnswer> = {
  'platform-category.move': allowed,
  'platform-category.merge': allowed,
  'platform-category.archive': allowed,
  'platform-category.move-products': allowed,
};
const tree = (): TreeBody => ({
  treeVersion: 7,
  defaultLocale: 'en',
  supportedLocales: ['en', 'fa'],
  requiredLocales: ['en'],
  complete: true,
  categories: rows,
  actions: {},
});
const detail = (r: CategoryRow, over: Partial<DetailBody> = {}): DetailBody => ({
  category: r,
  path: [{ id: r.id, slug: r.slug, name: r.names[0]?.name ?? null }],
  requiredLocales: ['en'],
  missingLocales: [],
  revisions: [],
  complete: true,
  actions,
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
  ...over,
});
const ok = (body: unknown): ApiResult<unknown> => ({ ok: true, status: 200, body });
const wrap = (n: number, version: number, status = 'active') =>
  ok({ category: { id: id(n), slug: `c-${n}`, status, version, revisionNo: 2, treeVersion: 8 } });

/** Serves the tree and each category; `write` answers every non-GET (and may change `rows`). */
function serve(write: (method: string, path: string) => ApiResult<unknown> = () => wrap(2, 4)) {
  call.mockImplementation((method: string, path: string) => {
    if (method !== 'GET') return Promise.resolve(write(method, path));
    if (path === 'catalog/admin/categories') return Promise.resolve(ok(tree()));
    const found = rows.find((c) => path === `catalog/admin/categories/${c.id}`);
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
const page = (n: number, props: Partial<React.ComponentProps<typeof CategoryPage>> = {}) =>
  view(
    <CategoryPage
      id={id(n)}
      canEdit
      canRestructure
      csrfToken="tok"
      storefrontOrigin="https://shop.example.test"
      {...props}
    />,
  );

const name = () => screen.getByLabelText<HTMLInputElement>('Name (English)');
const type = (text: string) => fireEvent.change(name(), { target: { value: text } });

beforeEach(() => {
  resetRows();
  call.mockReset();
  window.history.replaceState(null, '', '/');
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

describe('category page header', () => {
  it('names the category with its state, the toggle, View on site, Add subcategory and More', async () => {
    serve();
    page(2);
    expect(await screen.findByRole('heading', { level: 1, name: 'Rice' })).toBeTruthy();
    const toggle = screen.getByRole<HTMLButtonElement>('switch', { name: /Shown to buyers/ });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('Saves at once')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View on site' }).getAttribute('href')).toBe(
      'https://shop.example.test/c/c-2',
    );
    expect(screen.getByRole('button', { name: 'Add subcategory' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'More actions for Rice' })).toBeTruthy();
  });

  it('gives a reader no buttons and one message', async () => {
    serve();
    page(2, { canEdit: false, canRestructure: false });
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    expect(screen.getByText("Your role can't change categories.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add subcategory' })).toBeNull();
    expect(screen.queryByRole('button', { name: /More actions/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Save changes/ })).toBeNull();
    expect(
      screen.getByRole<HTMLButtonElement>('switch', { name: /Shown to buyers/ }).disabled,
    ).toBe(true);
    expect(name().readOnly).toBe(true);
  });

  it('asks before hiding, says how many subcategories go with it, and sends the tree version', async () => {
    serve();
    page(1);
    await screen.findByRole('heading', { level: 1, name: 'Pantry' });
    fireEvent.click(screen.getByRole('switch', { name: /Shown to buyers/ }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Hide Pantry?')).toBeTruthy();
    expect(within(dialog).getByText(/Also hides 2 subcategories/)).toBeTruthy();
    expect(writes()).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hide' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]).toEqual([
      'POST',
      `catalog/admin/categories/${id(1)}/hide`,
      { treeVersion: 7 },
      'tok',
    ]);
    await expectToast('Category hidden.');
  });

  it('shows a hidden category at once, keeps the typed text and names the new version on Save', async () => {
    serve((method, path) => {
      if (path.endsWith('/show')) {
        rows = rows.map((r) => (r.id === id(3) ? { ...r, status: 'active', version: 4 } : r));
        return wrap(3, 4);
      }
      return wrap(3, 5);
    });
    page(3);
    await screen.findByRole('heading', { level: 1, name: 'Oils' });
    type('Cooking oils');
    fireEvent.click(screen.getByRole('switch', { name: /Shown to buyers/ }));
    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: /Shown to buyers/ }).getAttribute('aria-checked'),
      ).toBe('true'),
    );
    expect(name().value).toBe('Cooking oils');
    expect(screen.getByRole('tab', { name: /Details/, selected: true })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()[1]![2]).toMatchObject({ version: 4 });
  });

  it('turns the toggle off with a reason when a parent is hidden, and links to the parent', async () => {
    serve();
    page(5);
    await screen.findByRole('heading', { level: 1, name: 'Olive' });
    expect(
      screen.getByRole<HTMLButtonElement>('switch', { name: /Shown to buyers/ }).disabled,
    ).toBe(true);
    expect(screen.getByRole('link', { name: 'Show Oils first.' }).getAttribute('href')).toBe(
      `/catalog/categories/${id(3)}`,
    );
  });

  it('makes a merged category read only and links to where it went', async () => {
    serve();
    page(6);
    await screen.findByRole('heading', { level: 1, name: 'Old' });
    expect(screen.getByText(/merged into Pantry/)).toBeTruthy();
    expect(screen.queryByRole('switch', { name: /Shown to buyers/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add subcategory' })).toBeNull();
    expect(name().readOnly).toBe(true);
  });
});

describe('category page More menu', () => {
  async function menu(n: number, title: string) {
    serve();
    page(n);
    await screen.findByRole('heading', { level: 1, name: title });
    fireEvent.click(screen.getByRole('button', { name: `More actions for ${title}` }));
    return screen.getByRole('menu');
  }

  it('holds the restructure actions with the reason of each one that is off', async () => {
    const list = await menu(1, 'Pantry');
    const item = (label: string) =>
      within(list).getByRole<HTMLElement>('menuitem', { name: new RegExp(label) });
    expect(item('Move to another parent').getAttribute('aria-disabled')).not.toBe('true');
    expect(item('Move its products').getAttribute('aria-disabled')).toBe('true');
    expect(within(list).getByText('No products sit directly in it.')).toBeTruthy();
    expect(item('Archive').getAttribute('aria-disabled')).toBe('true');
    expect(within(list).getByText('Move or archive its 2 subcategories first.')).toBeTruthy();
    expect(within(list).queryByRole('menuitem', { name: /Discard/ })).toBeNull();
  });

  it('offers Discard, not Archive, for a hidden category that never went live', async () => {
    const list = await menu(5, 'Olive');
    expect(within(list).getByRole('menuitem', { name: /Discard/ })).toBeTruthy();
    expect(within(list).queryByRole('menuitem', { name: /Archive/ })).toBeNull();
  });

  it('shows no restructure action without the permission', async () => {
    serve();
    page(2, { canRestructure: false });
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Rice' }));
    const list = screen.getByRole('menu');
    expect(within(list).queryByRole('menuitem', { name: /Move to another parent/ })).toBeNull();
    expect(within(list).getByRole('menuitem', { name: /Change URL name/ })).toBeTruthy();
  });

  it('explains an API denial under the action', async () => {
    serve();
    rows[1] = rows[1]!;
    call.mockImplementation((method: string, path: string) => {
      if (method !== 'GET') return Promise.resolve(wrap(2, 4));
      if (path === 'catalog/admin/categories') return Promise.resolve(ok(tree()));
      return Promise.resolve(
        ok(
          detail(rows[1]!, {
            actions: {
              ...actions,
              'platform-category.merge': {
                allowed: false,
                denial: 'access.acting-as-refused',
              },
            },
          }),
        ),
      );
    });
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Rice' }));
    expect(screen.getByText('Not available while acting as a seller.')).toBeTruthy();
  });
});

describe('category page Details tab and the leave guard', () => {
  it('saves the words with the version it read and shows the Save bar only while unsaved', async () => {
    serve();
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    type('Long grain rice');
    expect(screen.getByRole('tab', { name: /Details/ }).textContent).toContain('•');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    const [method, path, body] = writes()[0]!;
    expect(method).toBe('PATCH');
    expect(path).toBe(`catalog/admin/categories/${id(2)}`);
    expect(body).toMatchObject({
      version: 3,
      texts: { en: { name: 'Long grain rice' } },
      showInMenu: true,
    });
    await expectToast('Details saved.');
  });

  it('keeps the tab and the language after a save', async () => {
    serve();
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'fa' } });
    fireEvent.change(screen.getByLabelText('Name (Persian)'), { target: { value: 'برنج' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    await expectToast('Details saved.');
    expect(screen.getByLabelText<HTMLSelectElement>('Language').value).toBe('fa');
  });

  it('puts the words back on Discard', async () => {
    serve();
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    type('Changed');
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(name().value).toBe('Rice');
    expect(writes()).toHaveLength(0);
  });

  it('asks before another tab, and Stay keeps the text', async () => {
    serve();
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    type('Changed');
    fireEvent.click(screen.getByRole('tab', { name: 'Products' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Leave without saving?')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: /Stay/ }));
    expect(name().value).toBe('Changed');
    expect(screen.getByRole('tab', { name: /Details/, selected: true })).toBeTruthy();
  });

  it('moves to the other tab on Leave and drops the text', async () => {
    serve();
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    type('Changed');
    fireEvent.click(screen.getByRole('tab', { name: 'Products' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Leave/ }));
    expect(screen.getByRole('tab', { name: 'Products', selected: true })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Details' }));
    expect(name().value).toBe('Rice');
  });

  it('changes tab without a question when nothing is unsaved', async () => {
    serve();
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    fireEvent.click(screen.getByRole('tab', { name: 'Products' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Products', selected: true })).toBeTruthy();
  });

  it('asks before a menu action, and opens it on Leave', async () => {
    serve();
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    type('Changed');
    fireEvent.click(screen.getByRole('button', { name: 'Add subcategory' }));
    expect(screen.getByText('Leave without saving?')).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Leave/ }));
    await waitFor(() => expect(screen.getByText('Add a child of Rice')).toBeTruthy());
  });

  it('asks before a link to another category', async () => {
    serve();
    page(4);
    await screen.findByRole('heading', { level: 1, name: 'Basmati' });
    type('Changed');
    const back = screen.getByRole('link', { name: 'Back to the category tree' });
    const proceeded = fireEvent.click(back);
    expect(proceeded).toBe(false);
    expect(screen.getByText('Leave without saving?')).toBeTruthy();
  });

  it('asks before the URL name dialog is closed with text typed in it', async () => {
    serve();
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    fireEvent.click(screen.getByRole('button', { name: 'Change…' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('URL name'), { target: { value: 'rice-new' } });
    fireEvent.keyDown(dialog, { key: 'Escape' });
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(await within(dialog).findByText(/Close without changing the URL name/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    expect(within(dialog).queryByText(/Close without changing/)).toBeNull();
    expect(within(dialog).getByLabelText<HTMLInputElement>('URL name').value).toBe('rice-new');
  });

  it('keeps what was typed and offers Read again after another admin changed the category', async () => {
    serve(() => ({
      ok: false,
      failure: { status: 409, code: 'conflict.stale' },
    }));
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    type('Mine');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByRole('button', { name: 'Read again' })).toBeTruthy();
    expect(name().value).toBe('Mine');
  });
});

describe('category page tabs (phase 1, PR 2)', () => {
  const linksBody = {
    own: { featureSetId: null, filters: [], version: 3 },
    effective: {
      featureSet: { id: 'fs1', code: 'pantry', fromCategoryId: id(1), inherited: true },
      filters: [],
    },
  };
  function serveTabs() {
    call.mockImplementation((method: string, path: string) => {
      if (method !== 'GET') return Promise.resolve(wrap(2, 4));
      if (path === 'catalog/admin/categories') return Promise.resolve(ok(tree()));
      if (path.endsWith('/attribute-links')) return Promise.resolve(ok(linksBody));
      if (path.startsWith('catalog/admin/feature-sets'))
        return Promise.resolve(
          ok({ items: [{ id: 'fs2', code: 'dairy', status: 'active' }], truncated: false }),
        );
      if (path.startsWith('catalog/admin/attributes'))
        return Promise.resolve(ok({ locales: { default: 'en', supported: ['en'] }, items: [] }));
      if (path.endsWith('/allergen-preset'))
        return Promise.resolve(
          ok({
            categoryId: id(2),
            offered: ['milk', 'fish'],
            groups: {},
            own: { contains: [], mayContain: [] },
            effective: { categoryId: id(1), contains: ['fish'], mayContain: [], inherited: true },
          }),
        );
      if (path.endsWith('/age-rules'))
        return Promise.resolve(ok({ categoryId: id(2), regions: [], own: [], effective: [] }));
      if (path.includes('/impact'))
        return Promise.resolve(
          ok({
            products: 5,
            directProducts: 2,
            offers: 9,
            listedOffers: 8,
            offersWithActiveTag: 0,
            descendants: 1,
            complete: true,
          }),
        );
      const found = rows.find((c) => path === `catalog/admin/categories/${c.id}`);
      return Promise.resolve(found === undefined ? ok(null) : ok(detail(found)));
    });
  }

  it('edits the attribute set directly, names the parent it comes from, and asks before leaving it unsaved', async () => {
    serveTabs();
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    fireEvent.click(screen.getByRole('tab', { name: 'Attributes and filters' }));
    expect(screen.queryByRole('button', { name: 'Edit attribute links' })).toBeNull();
    expect(await screen.findByText('Uses pantry, from Pantry.')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Use own attribute set'));
    fireEvent.change(await screen.findByLabelText('Attribute set', { selector: 'select' }), {
      target: { value: 'fs2' },
    });
    expect(screen.getByRole('tab', { name: /Attributes and filters/ }).textContent).toContain('•');
    fireEvent.click(screen.getByRole('tab', { name: 'Products' }));
    expect(screen.getByText('Leave without saving?')).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Stay/ }));
    expect(
      screen.getByRole('tab', { name: /Attributes and filters/, selected: true }),
    ).toBeTruthy();
  });

  it('asks before leaving an allergen preset that is not saved', async () => {
    serveTabs();
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    fireEvent.click(screen.getByRole('tab', { name: 'Product rules' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use own for this category' }));
    expect(screen.getByRole('tab', { name: /Product rules/ }).textContent).toContain('•');
    fireEvent.click(screen.getByRole('tab', { name: 'Details' }));
    expect(screen.getByText('Leave without saving?')).toBeTruthy();
  });

  it('gives the Products tab View products and Move its products, with the reason when it is off', async () => {
    serveTabs();
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    fireEvent.click(screen.getByRole('tab', { name: 'Products' }));
    const view = await screen.findByRole('link', { name: 'View products' });
    expect(view.getAttribute('href')).toBe(`/catalog/products?categoryId=${id(2)}`);
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Move its products…' }).disabled,
    ).toBe(false);
    cleanup();
    serveTabs();
    page(1);
    await screen.findByRole('heading', { level: 1, name: 'Pantry' });
    fireEvent.click(screen.getByRole('tab', { name: 'Products' }));
    const move = await screen.findByRole<HTMLButtonElement>('button', {
      name: 'Move its products…',
    });
    expect(move.disabled).toBe(true);
    expect(screen.getByText('No products sit directly in it.')).toBeTruthy();
  });

  it('moves View on site and Add subcategory into More on a narrow screen', async () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    });
    serve();
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    expect(screen.queryByRole('button', { name: 'Add subcategory' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'View on site' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Rice' }));
    const list = screen.getByRole('menu');
    expect(within(list).getByRole('menuitem', { name: 'View on site' })).toBeTruthy();
    expect(within(list).getByRole('menuitem', { name: 'Add subcategory' })).toBeTruthy();
  });
});

describe('category page Details save: reviews and refusals (moved from the tree pane)', () => {
  /** Serves the pages with a review setting on the category read and a given answer to every write. */
  function serveWith(write: ApiResult<unknown>, review?: { reviewed: boolean; risk: string }) {
    call.mockImplementation((method: string, path: string) => {
      if (method !== 'GET') return Promise.resolve(write);
      if (path === 'catalog/admin/categories') return Promise.resolve(ok(tree()));
      const found = rows.find((c) => path === `catalog/admin/categories/${c.id}`);
      if (found === undefined) return Promise.resolve(ok(null));
      return Promise.resolve(
        ok(review === undefined ? detail(found) : { ...detail(found), review }),
      );
    });
  }
  const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  const refused = (status: number, code: string, fields?: { path: string; code: string }[]) =>
    ({
      ok: false,
      failure: { status, code, ...(fields === undefined ? {} : { details: { fields } }) },
    }) as ApiResult<unknown>;

  it('writes the Persian name right to left and marks the language Missing while it is empty', async () => {
    serveWith(wrap(2, 4));
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    const language = screen.getByLabelText<HTMLSelectElement>('Language');
    expect(within(language).getByRole('option', { name: 'Persian · Missing' })).toBeTruthy();
    fireEvent.change(language, { target: { value: 'fa' } });
    const persian = screen.getByLabelText('Name (Persian)');
    expect(persian.getAttribute('dir')).toBe('rtl');
    fireEvent.change(persian, { target: { value: 'برنج' } });
    save();
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]![2]).toMatchObject({
      version: 3,
      texts: { en: { name: 'Rice' }, fa: { name: 'برنج', shortDescription: null, keywords: [] } },
    });
  });

  it('sends no note where the save is not reviewed', async () => {
    serveWith(wrap(2, 4), { reviewed: false, risk: 'low' });
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    type('Long grain rice');
    expect(screen.queryByLabelText('Note for reviewers')).toBeNull();
    save();
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect('note' in (writes()[0]![2] as object)).toBe(false);
  });

  it('asks for a trimmed note where the save is reviewed, and says it was sent for review', async () => {
    serveWith(
      ok({
        category: {
          id: id(2),
          slug: 'c-2',
          status: 'active',
          version: 4,
          revisionNo: 2,
          treeVersion: 8,
        },
        request: { id: 'r1', number: 41 },
      }),
      { reviewed: true, risk: 'medium' },
    );
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    type('Long grain rice');
    save();
    expect(writes()).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('Note for reviewers'), {
      target: { value: '  New aisle  ' },
    });
    save();
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0]![2]).toMatchObject({ note: 'New aisle' });
    await expectToast('Sent for review (SR-41)', 'info');
  });

  it('shows a refused note at the note field only', async () => {
    serveWith(refused(400, 'validation.failed', [{ path: 'note', code: 'required' }]), {
      reviewed: true,
      risk: 'medium',
    });
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    type('Long grain rice');
    fireEvent.change(screen.getByLabelText('Note for reviewers'), { target: { value: 'Why' } });
    save();
    expect(await screen.findByText(/The note was refused/)).toBeTruthy();
    expect(screen.queryByText(/Some fields need attention/)).toBeNull();
  });

  it.each(['en', 'fa', 'ar'])('shows a claim word refused in %s at that language', async (code) => {
    serveWith(
      refused(422, 'category.claim-word', [{ path: `texts.${code}.name`, code: 'claim-word' }]),
    );
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    type('Halal rice');
    save();
    expect(await screen.findAllByText(/names a certification or a similar claim/)).not.toHaveLength(
      0,
    );
  });

  it('marks the keywords field when a keyword is refused', async () => {
    serveWith(
      refused(422, 'category.claim-word', [{ path: 'texts.en.keywords.2', code: 'claim-word' }]),
    );
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    type('Long grain rice');
    save();
    const keywords = await screen.findByLabelText(/Keywords/);
    await waitFor(() => expect(keywords.getAttribute('aria-invalid')).toBe('true'));
  });

  it('shows the search preview from the typed words', async () => {
    serveWith(wrap(2, 4));
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    fireEvent.change(screen.getByLabelText(/Search title/), { target: { value: 'Rice staples' } });
    expect(screen.getByTestId('preview-title').textContent).toBe('Rice staples');
    expect(screen.getByTestId('preview-url').textContent).toContain('/c/c-2');
  });
});

describe('category page: exact reasons from the API', () => {
  it('words a depth limit, a subcategory count and a move in progress under the item', async () => {
    call.mockImplementation((method: string, path: string) => {
      if (method !== 'GET') return Promise.resolve(wrap(2, 4));
      if (path === 'catalog/admin/categories') return Promise.resolve(ok(tree()));
      const found = rows.find((c) => path === `catalog/admin/categories/${c.id}`);
      return Promise.resolve(
        found === undefined
          ? ok(null)
          : ok(
              detail(found, {
                actions: {
                  'platform-category.move': {
                    allowed: false,
                    denial: 'category.depth-exceeded',
                    details: { max: 4 },
                  },
                  'platform-category.merge': {
                    allowed: false,
                    denial: 'category.has-subcategories',
                    details: { count: 3 },
                  },
                  'platform-category.move-products': {
                    allowed: false,
                    denial: 'category.move-in-progress',
                  },
                },
              }),
            ),
      );
    });
    page(2);
    await screen.findByRole('heading', { level: 1, name: 'Rice' });
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Rice' }));
    expect(screen.getByText('It would go deeper than 4 levels.')).toBeTruthy();
    expect(screen.getByText('Move or archive its 3 subcategories first.')).toBeTruthy();
    expect(screen.getByText('Another move of its products is still running.')).toBeTruthy();
  });
});
