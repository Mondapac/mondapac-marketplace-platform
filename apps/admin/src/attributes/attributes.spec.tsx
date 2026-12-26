// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import { expectFlash, expectNoToast, expectToast } from '../../test/toast-spy.ts';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../api/client.ts';
import { AttributeDetailPage } from './attribute-detail-page.tsx';
import { FeatureSetPage } from './feature-set-page.tsx';
import { FeatureSetsView } from './feature-sets-view.tsx';
import { AttributesView } from './attributes-view.tsx';
import { changeLineOf } from './history.ts';
import type {
  MarketUnit,
  AttributeDetail,
  AttributePage,
  AttributeRow,
  FeatureSetDetail,
  FeatureSetRow,
  MarketLocales,
  OpenRelaxation,
  Tab,
} from './types.ts';
import { agree } from '../../test/confirm-question.ts';

/** Opens a row's Actions menu and picks an item. */
async function pickAction(menuName: string, item: string) {
  fireEvent.click(await screen.findByRole('button', { name: menuName }));
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
}

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;

/** Two Markets (rule: a test that only passes for AU is a bug). */
const MARKETS: readonly { readonly name: string; readonly locales: MarketLocales }[] = [
  { name: 'AU', locales: { default: 'en-AU', supported: ['en-AU'] } },
  { name: 'ZZ', locales: { default: 'ja-JP', supported: ['ja-JP', 'fa-IR'] } },
];

const unitsOf = (locales: MarketLocales): MarketUnit[] =>
  [
    ['g', 'mass', 'g'],
    ['kg', 'mass', 'kg'],
    ['ml', 'volume', 'ml'],
    ['l', 'volume', 'L'],
    ['mm', 'length', 'mm'],
    ['count', 'count', 'each'],
  ].map(([code, dimension, label]) => ({
    code: code!,
    dimension: dimension!,
    labels: { [locales.default]: label! },
  }));

const row = (
  locales: MarketLocales,
  n: number,
  over: Partial<AttributeRow> = {},
): AttributeRow => ({
  id: id(n),
  code: `attr-${n}`,
  dataType: 'select',
  localizable: true,
  status: 'active',
  names: { [locales.default]: `Attribute ${n}` },
  material: false,
  isVariantOption: false,
  revisionNo: 1,
  missingLocales: [],
  productCount: 0,
  featureSetCount: 0,
  ...over,
});
const page = (
  locales: MarketLocales,
  items: AttributeRow[],
  over: Partial<AttributePage> = {},
): AttributePage => ({
  items,
  nextAfterId: null,
  total: items.length,
  page: 1,
  pageSize: 25,
  paging: 'pages',
  hasNext: false,
  totalAll: items.length,
  locales,
  units: unitsOf(locales),
  featureSets: [{ id: id(50), code: 'grocery-sauces' }],
  truncated: false,
  ...over,
});
const detail = (
  locales: MarketLocales,
  n: number,
  over: Partial<AttributeDetail> = {},
): AttributeDetail => ({
  ...row(locales, n),
  createdByKind: 'seed',
  createdAt: '2026-10-01T01:00:00.000Z',
  version: 1,
  bounds: {},
  display: {
    helpText: {},
    showOnProductPage: true,
    searchable: false,
    canBeFilter: false,
    internalNote: null,
    position: 0,
  },
  options: [
    {
      code: 'mild',
      labels: { [locales.default]: 'Mild' },
      active: true,
      position: 0,
      productCount: 4,
    },
    {
      code: 'hot',
      labels: { [locales.default]: 'Hot' },
      active: false,
      position: 1,
      productCount: 0,
    },
  ],
  productCount: 4,
  usedIn: [
    {
      featureSetId: id(50),
      featureSetCode: 'grocery-sauces',
      featureSetStatus: 'active',
      groupCode: 'taste',
      required: true,
      isVariantOption: false,
    },
  ],
  history: [
    {
      revisionNo: 2,
      createdAt: '2026-10-02T01:00:00.000Z',
      authorKind: 'admin',
      authorAccountId: id(77),
      changes: [
        { field: `name.${locales.default}`, before: 'Heat', after: `Attribute ${n}` },
        { field: 'option.hot.active', before: true, after: false },
      ],
    },
    {
      revisionNo: 1,
      createdAt: '2026-10-01T01:00:00.000Z',
      authorKind: 'seed',
      authorAccountId: null,
      changes: [],
    },
  ],
  historyTruncated: false,
  locales,
  units: unitsOf(locales),
  ...over,
});
const featureSet = (n: number, over: Partial<FeatureSetRow> = {}): FeatureSetRow => ({
  id: id(n),
  code: `set-${n}`,
  status: 'active',
  revisionNo: 1,
  groupCount: 1,
  attributeCount: 2,
  productCount: 3,
  ...over,
});
const featureSetDetail = (locales: MarketLocales, n: number): FeatureSetDetail => ({
  id: id(n),
  code: `set-${n}`,
  status: 'active',
  revisionNo: 1,
  createdAt: '2026-10-01T01:00:00.000Z',
  groups: [
    {
      groupCode: 'taste',
      attributes: [
        {
          code: 'attr-1',
          required: true,
          isVariantOption: true,
          attributeId: id(1),
          names: { [locales.default]: 'Attribute 1' },
          dataType: 'select',
          status: 'active',
          material: true,
        },
        {
          code: 'gone',
          required: false,
          isVariantOption: false,
          attributeId: null,
          names: null,
          dataType: null,
          status: null,
          material: null,
        },
      ],
    },
  ],
  productCount: 3,
  locales,
});

type Handler = ApiResult<unknown> | (() => ApiResult<unknown>);
const ok = (body: unknown): ApiResult<unknown> => ({ ok: true, status: 200, body });
const refuse = (status: number, code: string): ApiResult<unknown> => ({
  ok: false,
  failure: { status, code },
});

/** Answers by `METHOD path`: the longest registered prefix of the call wins. */
function serve(routes: Record<string, Handler>) {
  call.mockImplementation((method, path) => {
    const key = `${method} ${path}`;
    const hit = Object.keys(routes)
      .filter((route) => key.startsWith(route))
      .sort((a, b) => b.length - a.length)[0];
    let handler = hit === undefined ? undefined : routes[hit];
    // The History tab reads its revisions when it is on screen (the phone shows every section):
    // a route for the attribute alone is a prefix of that read, so it must not answer it.
    if (/\/revisions\?/.test(key) && !(hit ?? '').includes('/revisions')) {
      handler = ok({ items: [], next: null });
    }
    if (/\/changes\?/.test(key) && !(hit ?? '').includes('/changes')) {
      handler = ok({ items: [], next: null });
    }
    // No saved filters unless a test serves some, and only for this list's own key: a read of
    // any other key is an unexpected call, so a wrong key fails the test.
    if (
      handler === undefined &&
      key === 'GET lists/admin/saved-filters?listKey=admin.catalog.attributes'
    ) {
      return Promise.resolve(ok({ items: [], canShare: false }) as never);
    }
    if (handler === undefined) throw new Error(`unexpected call ${key}`);
    return Promise.resolve((typeof handler === 'function' ? handler() : handler) as never);
  });
}
/** Picks an option of a searchable dropdown by the dropdown's label. */
async function choose(
  scope: Pick<typeof screen, 'getByRole'>,
  label: string | RegExp,
  option: string | RegExp,
) {
  fireEvent.click(scope.getByRole('combobox', { name: label }));
  const list = await screen.findByRole('listbox', { name: label });
  fireEvent.click(within(list).getByRole('option', { name: option }));
}
const calls = (prefix: string) =>
  call.mock.calls.filter(([m, path]) => m === 'GET' && path.startsWith(prefix)).map(([, p]) => p);

const REAL_LOCATION = Object.getOwnPropertyDescriptor(window, 'location');

/** Replaces `window.location.assign` for one test; the returned function puts the real one back. */
function spyOnAssign() {
  const assign = vi.fn();
  const original = Object.getOwnPropertyDescriptor(window, 'location');
  Object.defineProperty(window, 'location', {
    value: { ...window.location, assign },
    writable: true,
    configurable: true,
  });
  return {
    assign,
    restore: () => {
      if (original !== undefined) Object.defineProperty(window, 'location', original);
    },
  };
}

function mountSets(options: { canEdit?: boolean; initialId?: string | null } = {}) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <FeatureSetsView
        canEdit={options.canEdit ?? false}
        initialId={options.initialId ?? null}
        csrfToken="csrf-1"
      />
    </NextIntlClientProvider>,
  );
}

function mount(
  options: {
    canEdit?: boolean;
    canDecide?: boolean;
    canRestructure?: boolean;
    startEditing?: boolean;
    initialTab?: Tab;
    initialId?: string | null;
  } = {},
) {
  const detail = (options.initialTab ?? 'attributes') === 'attributes' && options.initialId;
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {detail ? (
        <AttributeDetailPage
          attributeId={detail}
          canEdit={options.canEdit ?? false}
          canRestructure={options.canRestructure ?? false}
          startEditing={options.startEditing ?? false}
          csrfToken="csrf-1"
          changesList={{
            paging: 'pages',
            accountId: id(900),
            marketId: 'AU',
            csrfToken: 'csrf-1',
          }}
        />
      ) : (
        <AttributesView
          canEdit={options.canEdit ?? false}
          csrfToken="csrf-1"
          canDecide={options.canDecide ?? false}
          canRestructure={options.canRestructure ?? false}
          initialTab={options.initialTab ?? 'attributes'}
          paging="pages"
          accountId="a"
          marketId="AU"
          zone="Australia/Brisbane"
        />
      )}
    </NextIntlClientProvider>,
  );
}

describe.each(MARKETS)('admin attributes ($name)', ({ locales }) => {
  const other = locales.supported.find((locale) => locale !== locales.default) ?? null;

  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, '', '/catalog/attributes');
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    cleanup();
    if (REAL_LOCATION !== undefined) Object.defineProperty(window, 'location', REAL_LOCATION);
  });

  it('lists attributes in a table with their badges and counts, each opening its own page', async () => {
    serve({
      'GET catalog/admin/attributes?': ok(
        page(locales, [
          row(locales, 1, { material: true, productCount: 12, featureSetCount: 2 }),
          row(locales, 2, {
            isVariantOption: true,
            status: 'draft',
            missingLocales: other === null ? [] : [other],
          }),
        ]),
      ),
    });
    mount();
    const link = await screen.findByRole('link', { name: 'Attribute 1' });
    expect(link.getAttribute('href')).toBe(`/catalog/attributes/${id(1)}`);
    const first = link.closest('tr') as HTMLElement;
    expect(within(first).getByText('Material')).toBeTruthy();
    expect(within(first).getByText('12')).toBeTruthy();
    const second = screen.getByRole('link', { name: 'Attribute 2' }).closest('tr') as HTMLElement;
    expect(within(second).getByText('Variant')).toBeTruthy();
    expect(within(second).getByText('Draft')).toBeTruthy();
    if (other !== null) {
      expect(within(second).getByText(/^Missing: /)).toBeTruthy();
    }
    const query = new URLSearchParams(calls('catalog/admin/attributes?')[0]!.split('?')[1]);
    expect(query.get('sort')).toBe('code');
    expect(query.get('direction')).toBe('asc');
    expect(query.get('page')).toBe('1');
    expect(query.get('paging')).toBe('pages');
    expect(query.get('limit')).toBeNull();
    // The languages and attribute sets arrive with the first answer; they do not read the list again.
    expect(calls('catalog/admin/attributes?')).toHaveLength(1);
  });

  it('opens an attribute from the Actions menu', async () => {
    const assign = vi.fn();
    const original = Object.getOwnPropertyDescriptor(window, 'location');
    Object.defineProperty(window, 'location', {
      value: { ...window.location, assign },
      writable: true,
      configurable: true,
    });
    serve({ 'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1)])) });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Attribute 1' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Open' }));
    expect(assign).toHaveBeenCalledWith(`/catalog/attributes/${id(1)}`);
    if (original !== undefined) Object.defineProperty(window, 'location', original);
  });

  const menuOf = async (name: string) => {
    fireEvent.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
    await screen.findByRole('menu');
    return screen.getAllByRole('menuitem').map((item) => item.textContent);
  };

  it('offers in the row menu what the attribute page offers, and no more than the role may do', async () => {
    serve({
      'GET catalog/admin/attributes?': ok(
        page(locales, [
          row(locales, 1),
          row(locales, 2, { material: true }),
          row(locales, 3, { status: 'draft' }),
          row(locales, 4, { dataType: 'text' }),
        ]),
      ),
    });
    mount({ canEdit: true, canRestructure: true });
    await screen.findByRole('link', { name: 'Attribute 1' });
    expect(await menuOf('Attribute 1')).toEqual([
      'Open',
      'Edit…',
      'Merge into attribute…',
      'Convert type…',
      'Archive…',
    ]);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(await menuOf('Attribute 2')).toEqual([
      'Open',
      'Edit…',
      'Turn off Material…',
      'Archive…',
    ]);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(await menuOf('Attribute 3')).toEqual(['Open', 'Edit…']);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(await menuOf('Attribute 4')).toEqual([
      'Open',
      'Edit…',
      'Merge into attribute…',
      'Archive…',
    ]);
    cleanup();
    mount({ canEdit: false, canRestructure: false });
    await screen.findByRole('link', { name: 'Attribute 1' });
    expect(await menuOf('Attribute 1')).toEqual(['Open']);
  });

  it('opens the editor from Edit…', async () => {
    const spy = spyOnAssign();
    serve({ 'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1)])) });
    mount({ canEdit: true });
    await menuOf('Attribute 1');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit…' }));
    expect(spy.assign).toHaveBeenCalledWith(`/catalog/attributes/${id(1)}?edit=1`);
    spy.restore();
  });

  it('shows the save bar only with a change, and Discard keeps the editor open with the saved text', async () => {
    serve({ [`GET catalog/admin/attributes/${id(1)}`]: ok(detail(locales, 1)) });
    mount({ canEdit: true, initialId: id(1), startEditing: true });
    const element = await screen.findByRole('form', { name: 'Edit attribute' });
    const form = within(element);
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    touchHelp(element);
    const bar = within(screen.getByRole('region', { name: 'Unsaved changes' }));
    fireEvent.click(bar.getByRole('button', { name: 'Discard' }));
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    expect(
      form.getAllByRole<HTMLInputElement>('textbox', { name: /^Help text in/ })[0]!.value,
    ).not.toBe('Shown next to the field.');
    expect(screen.getByRole('form', { name: 'Edit attribute' })).toBeTruthy();
  });

  it('opens the editor at once on the attribute page for ?edit=1', async () => {
    serve({ [`GET catalog/admin/attributes/${id(1)}`]: ok(detail(locales, 1)) });
    mount({ canEdit: true, initialId: id(1), startEditing: true });
    expect(await screen.findByRole('form', { name: 'Edit attribute' })).toBeTruthy();
    cleanup();
    mount({ canEdit: false, initialId: id(1), startEditing: true });
    await screen.findByRole('heading', { name: 'Attribute 1' });
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it('archives from the row after typing the code, and reads the list again', async () => {
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1)])),
      [`GET catalog/admin/attributes/${id(1)}/impact`]: ok({
        attribute: {
          id: id(1),
          code: 'attr-1',
          status: 'active',
          version: 4,
          material: false,
          isVariantOption: false,
          dataType: 'select',
        },
        impact: {
          publishedProducts: { count: 12, atLeast: false },
          drafts: { count: 3, atLeast: false },
          featureSetCount: 0,
          featureSets: [],
          categories: { count: 0, atLeast: false },
          filters: { count: 1, atLeast: false },
          liveVariantProducts: { count: 0, atLeast: false },
        },
      }),
      [`GET catalog/admin/attributes/${id(1)}`]: ok(detail(locales, 1)),
      [`POST catalog/admin/attributes/${id(1)}/archive`]: ok({
        attribute: { id: id(1), code: 'attr-1', status: 'archived', version: 5, revisionNo: 3 },
      }),
    });
    mount({ canEdit: true, canRestructure: true });
    await menuOf('Attribute 1');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive…' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Published products');
    const confirm = within(dialog).getByRole<HTMLButtonElement>('button', {
      name: 'Archive attribute',
    });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Type attr-1 to confirm' }), {
      target: { value: 'attr-1' },
    });
    fireEvent.click(confirm);
    await expectToast('Attribute archived.');
    expect(call).toHaveBeenCalledWith(
      'POST',
      `catalog/admin/attributes/${id(1)}/archive`,
      { version: 4 },
      'csrf-1',
    );
    await waitFor(() => expect(calls('catalog/admin/attributes?').length).toBeGreaterThan(1));
    // The attribute is read once for the dialog, not again by a new render.
    expect(
      call.mock.calls.filter(
        ([m, path]) => m === 'GET' && path === `catalog/admin/attributes/${id(1)}`,
      ),
    ).toHaveLength(1);
  });

  it('shows the sections of an attribute as accordions on a phone, with Back kept in reach', async () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('639'),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    serve({ [`GET catalog/admin/attributes/${id(1)}`]: ok(detail(locales, 1)) });
    mount({ initialId: id(1) });
    const panel = await screen.findByRole('region', { name: 'Attribute details' });
    await within(panel).findByRole('heading', { name: 'Attribute 1' });
    const sections = Array.from(panel.querySelectorAll('details'));
    expect(sections.map((section) => section.querySelector('summary')?.textContent)).toEqual([
      'Details',
      'Values',
      'Used in',
      'History',
    ]);
    expect(sections.map((section) => section.open)).toEqual([true, false, false, false]);
    expect(within(panel).queryByRole('tablist')).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Back to attributes' }).parentElement?.className,
    ).toContain('sticky');
  });

  it('shows the view-only notice without catalog.attribute.edit, and not with it', async () => {
    serve({ 'GET catalog/admin/attributes?': ok(page(locales, [])) });
    mount({ canEdit: false });
    expect(
      await screen.findByText(
        'You can view attributes. Ask a Platform Administrator to change them.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add attribute' })).toBeNull();
    cleanup();
    mount({ canEdit: true });
    await screen.findByText('No attributes yet');
    expect(screen.queryByText(/You can view attributes/)).toBeNull();
    expect(await screen.findByRole('button', { name: 'Add attribute' })).toBeTruthy();
  });

  it('sends the search as `search` and a view as its status, and the missing-language filter only with a second language', async () => {
    serve({ 'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1)])) });
    mount();
    await screen.findByRole('link', { name: 'Attribute 1' });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search attributes' }), {
      target: { value: 'Spicy' },
    });
    await waitFor(() =>
      expect(calls('catalog/admin/attributes?').at(-1)).toContain('search=Spicy'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Archived' }));
    await waitFor(() => {
      const last = calls('catalog/admin/attributes?').at(-1) ?? '';
      expect(last).toContain('status=archived');
      expect(last).toContain('search=Spicy');
      expect(last).not.toContain('q=');
    });
  });

  it('opens a saved filter as a tab with its search and view, and offers no second Save on it', async () => {
    const filter = {
      id: id(60),
      listKey: 'admin.catalog.attributes',
      name: 'Old spicy',
      visibility: 'me',
      payload: {
        v: 1,
        q: 'Spicy',
        filters: { status: 'archived' },
        sort: 'name',
        direction: 'asc',
      },
      ownedByMe: true,
      canManage: true,
    };
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1)])),
      'GET lists/admin/saved-filters?listKey=admin.catalog.attributes': ok({
        items: [filter],
        canShare: true,
      }),
    });
    mount();
    await screen.findByRole('link', { name: 'Attribute 1' });
    fireEvent.click(await screen.findByRole('button', { name: 'Old spicy' }));
    await waitFor(() => {
      const last = calls('catalog/admin/attributes?').at(-1) ?? '';
      expect(last).toContain('status=archived');
      expect(last).toContain('search=Spicy');
      expect(last).toContain('sort=name');
      expect(last).toContain('direction=asc');
    });
    expect(screen.queryByRole('button', { name: /Save filter/ })).toBeNull();
  });

  it('says so when there are none, and shows a retry on a failed list', async () => {
    let fail = true;
    serve({
      'GET catalog/admin/attributes?': () =>
        fail ? refuse(503, 'access.unavailable') : ok(page(locales, [row(locales, 1)])),
    });
    mount();
    expect(await screen.findByText(/could not be loaded/)).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: 'Attribute 1' })).toBeTruthy();
  });

  it('moves to the next page with the page buttons', async () => {
    serve({
      'GET catalog/admin/attributes?': ok(
        page(locales, [row(locales, 1)], { total: 40, hasNext: true }),
      ),
    });
    mount();
    await screen.findByRole('link', { name: 'Attribute 1' });
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }));
    await waitFor(() =>
      expect(calls('catalog/admin/attributes?').some((path) => path.includes('page=2'))).toBe(true),
    );
  });

  it('opens an attribute: details, values, used in and history', async () => {
    const withSecond = detail(locales, 1, {
      ...(other === null
        ? {}
        : {
            names: { [locales.default]: 'Attribute 1', [other]: 'ویژگی یک' },
            options: [
              {
                code: 'mild',
                labels: { [locales.default]: 'Mild', [other]: 'ملایم' },
                active: true,
                position: 0,
                productCount: 4,
              },
              {
                code: 'hot',
                labels: { [locales.default]: 'Hot' },
                active: false,
                position: 1,
                productCount: 0,
              },
            ],
          }),
    });
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1)])),
      [`GET catalog/admin/attributes/${id(1)}`]: ok(withSecond),
      'GET lists/admin/saved-filters?listKey=admin.catalog.attribute-changes': ok({
        items: [],
        canShare: false,
      }),
      [`GET catalog/admin/attributes/${id(1)}/changes?`]: ok({
        total: 1,
        page: 1,
        pageSize: 25,
        paging: 'pages',
        hasNext: false,
        items: [
          {
            revisionNo: 2,
            group: 'settings',
            field: 'maxLength',
            label: 'Longest text',
            item: null,
            locale: null,
            before: '100',
            after: '200',
            at: '2026-10-02T01:00:00.000Z',
            by: { kind: 'member', displayName: 'Ada Admin' },
            source: 'admin',
          },
        ],
      }),
      [`GET catalog/admin/attributes/${id(1)}/revisions?`]: ok({
        items: [
          {
            no: 2,
            at: '2026-10-02T01:00:00.000Z',
            by: { kind: 'member', displayName: 'Ada Admin' },
            source: 'admin',
            bulk: false,
            created: false,
            summary: [
              { group: 'settings', count: 1 },
              { group: 'changed', count: 1 },
            ],
          },
          {
            no: 1,
            at: '2026-10-01T01:00:00.000Z',
            by: { kind: 'platform', displayName: null },
            source: 'seed',
            bulk: false,
            created: true,
            summary: [],
          },
        ],
        next: null,
      }),
    });
    const assign = vi.fn();
    const original = Object.getOwnPropertyDescriptor(window, 'location');
    Object.defineProperty(window, 'location', {
      value: { ...window.location, assign },
      writable: true,
      configurable: true,
    });
    mount({ initialId: id(1) });
    const panel = await screen.findByRole('region', { name: 'Attribute details' });
    await within(panel).findByRole('heading', { name: 'Attribute 1' });
    expect(screen.getByRole('link', { name: 'Back to attributes' }).getAttribute('href')).toBe(
      '/catalog/attributes',
    );
    expect(within(panel).getAllByText('attr-1')[0]?.parentElement?.textContent).toBe(
      'attr-1 · One choice',
    );
    expect(within(panel).getByText('Added by the platform')).toBeTruthy();

    if (other !== null) {
      fireEvent.click(within(panel).getByRole('combobox', { name: 'Language' }));
      const choices = await screen.findByRole('listbox', { name: 'Language' });
      fireEvent.click(within(choices).getByRole('option', { name: /Persian/ }));
      const name = await within(panel).findByText('ویژگی یک');
      expect(name.getAttribute('dir')).toBe('rtl');
      expect(name.getAttribute('lang')).toBe(other);
    }

    fireEvent.click(within(panel).getByRole('button', { name: 'Values' }));
    const values = within(panel).getByRole('list', { name: 'Values' });
    expect(within(values).getByText('Mild')).toBeTruthy();
    expect(within(values).getByText('Inactive')).toBeTruthy();
    expect(within(values).getByText('4 products')).toBeTruthy();
    if (other !== null) {
      await choose(within(panel), /^Show next to/, 'Persian');
      expect(within(panel).getByText('ملایم').getAttribute('dir')).toBe('rtl');
      expect(within(panel).getByText('Missing')).toBeTruthy();
    } else {
      expect(within(panel).queryByRole('combobox', { name: /^Show next to/ })).toBeNull();
    }

    fireEvent.click(within(panel).getByRole('button', { name: 'Used in' }));
    expect(within(panel).getByText('grocery-sauces')).toBeTruthy();
    expect(within(panel).getByText('Group: taste')).toBeTruthy();
    expect(within(panel).getByText('Required')).toBeTruthy();

    fireEvent.click(within(panel).getByRole('button', { name: 'History' }));
    expect(await within(panel).findByText('Revision 2')).toBeTruthy();
    expect(within(panel).getByText(/^Ada Admin/)).toBeTruthy();
    expect(within(panel).getByText('1 setting · 1 value changed')).toBeTruthy();
    expect(within(panel).getByText('Created')).toBeTruthy();
    expect((await within(panel).findAllByText('Longest text')).length).toBeGreaterThan(0);

    // The Changes view is a super list: rows, the total and the page controls of the Market.
    fireEvent.click(within(panel).getByRole('button', { name: 'Changes' }));
    expect(await within(panel).findByText(/1.1 of 1/)).toBeTruthy();
    expect(within(panel).getAllByText('Longest text').length).toBeGreaterThan(0);
    expect(
      call.mock.calls.some(
        ([method, path]) =>
          method === 'GET' &&
          typeof path === 'string' &&
          path.includes('/changes?') &&
          path.includes('paging=pages') &&
          path.includes('pageSize=25'),
      ),
    ).toBe(true);

    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    expect(assign).toHaveBeenCalledWith('/catalog/attributes');
    if (original !== undefined) Object.defineProperty(window, 'location', original);
  });

  it('says a non-choice attribute has no list of values', async () => {
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1)])),
      [`GET catalog/admin/attributes/${id(1)}`]: ok(
        detail(locales, 1, { dataType: 'boolean', options: [] }),
      ),
    });
    mount({ initialId: id(1) });
    const panel = await screen.findByRole('region', { name: 'Attribute details' });
    fireEvent.click(await within(panel).findByRole('button', { name: 'Values' }));
    expect(within(panel).getByText(/has no list of values/)).toBeTruthy();
  });

  it('says when the attribute is gone, and retries a failed read', async () => {
    let answer: ApiResult<unknown> = refuse(404, 'attribute.not-found');
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1)])),
      [`GET catalog/admin/attributes/${id(1)}`]: () => answer,
    });
    mount({ initialId: id(1) });
    expect(await screen.findByText('This attribute no longer exists.')).toBeTruthy();
    cleanup();
    answer = refuse(503, 'access.unavailable');
    mount({ initialId: id(1) });
    expect(await screen.findByText('We could not load this attribute. Try again.')).toBeTruthy();
    answer = ok(detail(locales, 1));
    const panel = screen.getByRole('region', { name: 'Attribute details' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Try again' }));
    expect(await within(panel).findByRole('heading', { name: 'Attribute 1' })).toBeTruthy();
  });

  it("lists attribute sets full width, each row a link to the set's own page", async () => {
    serve({
      'GET catalog/admin/feature-sets': ok({
        items: [
          featureSet(50, { names: { [locales.default]: 'Fresh meat' } }),
          featureSet(51, { status: 'archived' }),
        ],
        truncated: false,
        locales,
      }),
    });
    mountSets();
    const list = await screen.findByRole('list', { name: 'Attribute sets' });
    expect(within(list).getByText('Archived')).toBeTruthy();
    // The name leads, with the code under it; a set with no name shows its code once.
    expect(within(list).getByText('Fresh meat')).toBeTruthy();
    expect(within(list).getByText('set-50').parentElement?.textContent).toBe(
      'set-50 · 1 group, 2 attributes',
    );
    expect(within(list).getByText('1 group, 2 attributes')).toBeTruthy();
    expect(
      within(list)
        .getByRole('link', { name: /set-50/ })
        .getAttribute('href'),
    ).toBe('/catalog/attribute-sets/set-50');

    const search = screen.getByLabelText('Search by name or code');
    for (const text of ['fresh', 'set-50']) {
      fireEvent.change(search, { target: { value: text } });
      expect(screen.getAllByRole('link')).toHaveLength(1);
      expect(screen.getByRole('link', { name: /Fresh meat/ })).toBeTruthy();
    }
    fireEvent.change(search, { target: { value: 'nothing' } });
    expect(screen.getByText('No attribute sets match this search.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByRole('list', { name: 'Attribute sets' })).toBeTruthy();
  });

  it("passes an old ?id= link on to the set's own page", async () => {
    serve({
      'GET catalog/admin/feature-sets': ok({ items: [featureSet(50)], truncated: false, locales }),
    });
    const replace = vi.fn();
    const original = Object.getOwnPropertyDescriptor(window, 'location');
    Object.defineProperty(window, 'location', {
      value: { ...window.location, replace },
      writable: true,
      configurable: true,
    });
    mountSets({ initialId: id(50) });
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/catalog/attribute-sets/set-50'));
    if (original !== undefined) Object.defineProperty(window, 'location', original);
  });

  it('shows a set without edit permission as a read-only table', async () => {
    serve({
      'GET catalog/admin/feature-sets/': ok(featureSetDetail(locales, 50)),
      'GET catalog/admin/feature-sets': ok({ items: [featureSet(50)], truncated: false, locales }),
    });
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <FeatureSetPage code="set-50" canEdit={false} csrfToken="csrf-1" />
      </NextIntlClientProvider>,
    );
    expect(await screen.findByRole('heading', { name: 'set-50' })).toBeTruthy();
    const group = screen.getByRole('region', { name: 'Group: taste' });
    expect(within(group).getByText('Attribute 1')).toBeTruthy();
    expect(within(group).getAllByText('gone').length).toBeGreaterThan(0);
    expect(within(group).getByText('Material')).toBeTruthy();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.queryByRole('button', { name: /Move/ })).toBeNull();
  });

  it('says when an attribute set code is not in the Market', async () => {
    serve({ 'GET catalog/admin/feature-sets': ok({ items: [], truncated: false, locales }) });
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <FeatureSetPage code="nope" canEdit csrfToken="csrf-1" />
      </NextIntlClientProvider>,
    );
    expect(await screen.findByText('This attribute set no longer exists.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to attribute sets' }).getAttribute('href')).toBe(
      '/catalog/attribute-sets',
    );
  });

  it('retries a failed feature-set list, and says when there is none or more than shown', async () => {
    let answer: ApiResult<unknown> = refuse(503, 'access.unavailable');
    serve({ 'GET catalog/admin/feature-sets': () => answer });
    mountSets();
    expect(
      await screen.findByText('We could not load the attribute sets. Try again.'),
    ).toBeTruthy();
    answer = ok({ items: [], truncated: false, locales });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No attribute sets yet.')).toBeTruthy();
    cleanup();
    answer = ok({ items: [featureSet(50)], truncated: true, locales });
    mountSets();
    expect(await screen.findByText('Only the first 500 attribute sets are shown.')).toBeTruthy();
  });

  it('offers Add attribute set to an editor only, and opens the dialog', async () => {
    serve({
      'GET catalog/admin/feature-sets': ok({ items: [featureSet(50)], truncated: false, locales }),
    });
    mountSets();
    await screen.findByRole('list', { name: 'Attribute sets' });
    expect(screen.queryByRole('button', { name: 'Add attribute set' })).toBeNull();
    cleanup();
    mountSets({ canEdit: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Add attribute set' }));
    expect(screen.getByRole('dialog', { name: 'Add attribute set' })).toBeTruthy();
  });

  it('adds a set at once where the catalogue is not reviewed, and says so on its own page', async () => {
    serve({
      'GET catalog/admin/feature-sets': ok({
        items: [featureSet(50)],
        truncated: false,
        locales,
        review: { reviewed: false },
      }),
      'POST catalog/admin/feature-sets': ok({ featureSet: { id: id(51), code: 'poultry' } }),
    });
    const { assign, restore } = spyOnAssign();
    mountSets({ canEdit: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Add attribute set' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.queryByText(/approv/i)).toBeNull();
    fireEvent.change(dialog.getByLabelText(/Name in/), { target: { value: 'Poultry' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Add attribute set' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/catalog/attribute-sets/poultry'));
    expectFlash('Attribute set added.');
    expectNoToast('info');
    restore();
  });

  it('sends a set for approval where the catalogue is reviewed, and stays on the list', async () => {
    serve({
      'GET catalog/admin/feature-sets': ok({
        items: [featureSet(50)],
        truncated: false,
        locales,
        review: { reviewed: true },
      }),
      'POST catalog/admin/feature-sets': ok({ request: { id: id(9), number: 12 } }),
    });
    const { assign, restore } = spyOnAssign();
    mountSets({ canEdit: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Add attribute set' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/Nothing changes until another admin approves it/)).toBeTruthy();
    fireEvent.change(dialog.getByLabelText(/Name in/), { target: { value: 'Poultry' } });
    fireEvent.change(dialog.getByLabelText(/Note for reviewers/), { target: { value: 'New' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Send for approval' }));
    await expectToast(/^Sent for approval \(SR-12\)/, 'info');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(assign).not.toHaveBeenCalled();
    restore();
  });

  it('brings the details into view on a narrow screen', async () => {
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1)])),
      [`GET catalog/admin/attributes/${id(1)}`]: ok(detail(locales, 1)),
    });
    mount({ initialId: id(1) });
    const heading = await screen.findByRole('heading', { name: 'Attribute 1' });
    await waitFor(() => expect(scroll).toHaveBeenCalled());
    expect(document.activeElement).toBe(heading);
  });

  it('has no Brands or Attribute sets tab, and keeps the value suggestions out of Waiting for you without the decide key', () => {
    serve({ 'GET catalog/admin/attributes?': ok(page(locales, [])) });
    mount({ initialTab: 'waiting' });
    expect(screen.queryByRole('heading', { name: 'Value suggestions from sellers' })).toBeNull();
    expect(calls('catalog/admin/attribute-suggestions')).toEqual([]);
    expect(screen.queryByRole('link', { name: 'Brands' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Brands' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Attribute sets' })).toBeNull();
    expect(window.location.search).toBe('?tab=waiting');
  });

  const writes = (method: string) =>
    call.mock.calls
      .filter(([m]) => m === method)
      .map(([, path, body, csrf]) => ({ path, body, csrf }));

  it('adds a draft in two steps and opens it with its Draft badge and Publish', async () => {
    const created = detail(locales, 9, {
      status: 'draft',
      code: 'pack-size',
      names: { [locales.default]: 'Pack size' },
      missingLocales: other === null ? [] : [other],
    });
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1)])),
      'POST catalog/admin/attributes': {
        ok: true,
        status: 201,
        body: {
          attribute: { id: id(9), code: 'pack-size', status: 'draft', version: 1, revisionNo: 1 },
        },
      },
      [`GET catalog/admin/attributes/${id(9)}`]: ok(created),
    });
    const spy = spyOnAssign();
    mount({ canEdit: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Add attribute' }));
    const dialog = await screen.findByRole('dialog', { name: /^Add attribute/ });
    expect(within(dialog).getByText(/Size: Small, Medium, Large/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    const name = within(dialog).getByRole('textbox', { name: /^Name in/ });
    expect(name.getAttribute('lang')).toBe(locales.default);
    expect(within(dialog).queryByText('Fill this in.')).toBeNull();
    fireEvent.change(name, { target: { value: 'Pack size' } });
    expect(within(dialog).getByRole('textbox', { name: /^Code/ }).getAttribute('placeholder')).toBe(
      'pack-size',
    );
    fireEvent.change(within(dialog).getByRole('textbox', { name: /^Values in/ }), {
      target: { value: '500 g\n\n1 kg\n' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add as draft' }));

    // The new draft opens on its own page.
    await waitFor(() => expect(spy.assign).toHaveBeenCalledWith(`/catalog/attributes/${id(9)}`));
    spy.restore();
    const [post] = writes('POST');
    expect(post).toEqual({
      path: 'catalog/admin/attributes',
      csrf: 'csrf-1',
      body: {
        dataType: 'select',
        names: { [locales.default]: 'Pack size' },
        material: false,
        isVariantOption: false,
        bounds: {},
        options: [
          { labels: { [locales.default]: '500 g' }, active: true },
          { labels: { [locales.default]: '1 kg' }, active: true },
        ],
        helpText: {},
        showOnProductPage: true,
        searchable: false,
        canBeFilter: false,
        internalNote: null,
        position: 0,
      },
    });
  });

  it('adds a measure with its unit settings, and sends bounds in base units', async () => {
    const created = detail(locales, 9, {
      status: 'draft',
      dataType: 'measure',
      code: 'net-weight',
      names: { [locales.default]: 'Net weight' },
      options: [],
      bounds: {
        min: 1,
        measure: { dimension: 'mass', units: ['g', 'kg'], defaultUnit: 'g', decimals: 2 },
      },
    });
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1)])),
      'POST catalog/admin/attributes': {
        ok: true,
        status: 201,
        body: {
          attribute: { id: id(9), code: 'net-weight', status: 'draft', version: 1, revisionNo: 1 },
        },
      },
      [`GET catalog/admin/attributes/${id(9)}`]: ok(created),
    });
    const spy = spyOnAssign();
    mount({ canEdit: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Add attribute' }));
    const dialog = await screen.findByRole('dialog', { name: /^Add attribute/ });
    fireEvent.click(within(dialog).getByRole('radio', { name: /Number with unit/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    fireEvent.change(within(dialog).getByRole('textbox', { name: /^Name in/ }), {
      target: { value: 'Net weight' },
    });
    // Starts with every mass unit on and the base unit first; the Market's units only.
    expect(within(dialog).getByRole('checkbox', { name: 'kg' })).toHaveProperty('checked', true);
    expect(within(dialog).queryByRole('checkbox', { name: 'ml' })).toBeNull();
    fireEvent.change(within(dialog).getByRole('textbox', { name: /^Decimal places/ }), {
      target: { value: '2' },
    });
    fireEvent.change(within(dialog).getByRole('textbox', { name: /^Lowest value \(in g\)/ }), {
      target: { value: '1' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add as draft' }));
    await waitFor(() => expect(spy.assign).toHaveBeenCalledWith(`/catalog/attributes/${id(9)}`));
    spy.restore();
    expect(writes('POST')[0]?.body).toMatchObject({
      dataType: 'measure',
      bounds: {
        min: 1,
        measure: { dimension: 'mass', units: ['g', 'kg'], defaultUnit: 'g', decimals: 2 },
      },
      options: [],
    });
  });

  it('refuses a measure with no unit before sending, and shows the settings of a saved one', async () => {
    const measure = detail(locales, 1, {
      dataType: 'measure',
      options: [],
      bounds: {
        max: 5000,
        measure: { dimension: 'mass', units: ['g', 'kg'], defaultUnit: 'g', decimals: 2 },
      },
    });
    serve({
      'GET catalog/admin/attributes?': ok(
        page(locales, [row(locales, 1, { dataType: 'measure' })]),
      ),
      [`GET catalog/admin/attributes/${id(1)}`]: ok(measure),
    });
    mount({ canEdit: true, initialId: id(1) });
    const panel = await screen.findByRole('region', { name: 'Attribute details' });
    await within(panel).findByText('Kind of quantity');
    expect(within(panel).getByText('g, kg')).toBeTruthy();
    expect(within(panel).getByText('5000 g')).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Edit' }));
    const form = within(panel).getByRole('form', { name: 'Edit attribute' });
    // Published: the kind of quantity is fixed and the units in use stay on.
    expect(within(form).getByRole('combobox', { name: /^Kind of quantity/ })).toHaveProperty(
      'disabled',
      true,
    );
    expect(within(form).getByRole('checkbox', { name: 'kg' })).toHaveProperty('disabled', true);
  });

  it('asks for a code when the name has no Latin letters, and shows a claim word on its field', async () => {
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [])),
      'POST catalog/admin/attributes': {
        ok: false,
        failure: {
          status: 422,
          code: 'attribute.claim-word',
          details: { fields: [{ path: `names.${locales.default}`, code: 'claim-word' }] },
        },
      },
    });
    mount({ canEdit: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Add attribute' }));
    const dialog = await screen.findByRole('dialog', { name: /^Add attribute/ });
    fireEvent.click(within(dialog).getByRole('radio', { name: /Yes or no/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next' }));
    const name = within(dialog).getByRole('textbox', { name: /^Name in/ });
    fireEvent.change(name, { target: { value: 'パック' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add as draft' }));
    expect(await within(dialog).findByText(/Use lower-case letters|Fill this in/)).toBeTruthy();
    expect(writes('POST')).toEqual([]);
    expect(within(dialog).queryByRole('textbox', { name: /^Values in/ })).toBeNull();

    fireEvent.change(within(dialog).getByRole('textbox', { name: /^Code/ }), {
      target: { value: 'halal-pack' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add as draft' }));
    expect(await within(dialog).findByText(/^A name or value names a certification/)).toBeTruthy();
    const name2 = within(dialog).getByRole('textbox', { name: /^Name in/ });
    expect(name2.getAttribute('aria-invalid')).toBe('true');
    expect(within(dialog).getByText(/^This text names a certification/)).toBeTruthy();
  });

  it('edits the whole content with the version seen; a newer version asks to reload', async () => {
    let version = 3;
    const saved = () =>
      detail(locales, 1, {
        version,
        status: 'active',
        names: { [locales.default]: 'Heat' },
      });
    let refuse409 = true;
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1)])),
      [`GET catalog/admin/attributes/${id(1)}`]: () => ok(saved()),
      [`PUT catalog/admin/attributes/${id(1)}`]: () => {
        if (refuse409) {
          refuse409 = false;
          return refuse(409, 'attribute.stale');
        }
        version += 1;
        return ok({
          attribute: { id: id(1), code: 'attr-1', status: 'active', version, revisionNo: 3 },
        });
      },
    });
    mount({ canEdit: true, initialId: id(1) });
    const panel = await screen.findByRole('region', { name: 'Attribute details' });
    await within(panel).findByRole('heading', { name: 'Heat' });
    expect(within(panel).queryByRole('button', { name: 'Publish' })).toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: 'Edit' }));
    const form = within(panel).getByRole('form', { name: 'Edit attribute' });
    expect(within(form).getByRole('switch', { name: /Variant option/ })).toHaveProperty(
      'disabled',
      true,
    );
    fireEvent.click(within(form).getByRole('button', { name: 'Add value' }));
    const labels = within(form).getAllByRole('textbox', { name: /^Value 3 in/ });
    fireEvent.change(labels[0]!, { target: { value: 'Extra hot' } });
    if (other !== null) {
      await choose(within(form), 'Language', /Persian/);
      fireEvent.change(within(form).getByRole('textbox', { name: /^Name in Persian/ }), {
        target: { value: 'تندی' },
      });
      expect(
        within(form)
          .getByRole('textbox', { name: /^Name in Persian/ })
          .getAttribute('dir'),
      ).toBe('rtl');
    }
    fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
    expect(
      await within(panel).findByText(/^This attribute changed since you opened it/),
    ).toBeTruthy();
    const [first] = writes('PUT');
    expect(first?.body).toMatchObject({
      version: 3,
      names: {
        [locales.default]: 'Heat',
        ...(other === null ? {} : { [other]: 'تندی' }),
      },
      options: [
        { code: 'mild', labels: { [locales.default]: 'Mild' }, active: true },
        { code: 'hot', labels: { [locales.default]: 'Hot' }, active: false },
        { labels: { [locales.default]: 'Extra hot' }, active: true },
      ],
    });

    fireEvent.click(within(panel).getByRole('button', { name: 'Reload' }));
    await within(panel).findByRole('button', { name: 'Edit' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Edit' }));
    const again = within(panel).getByRole('form', { name: 'Edit attribute' });
    touchHelp(again);
    fireEvent.click(within(again).getByRole('button', { name: 'Save changes' }));
    await expectToast('Attribute saved.');
    expect(writes('PUT')[1]?.body).toMatchObject({ version: 3 });
  });

  describe('review note', () => {
    const open = async (over: Partial<AttributeDetail>) => {
      serve({
        'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1)])),
        [`GET catalog/admin/attributes/${id(1)}`]: ok(detail(locales, 1, over)),
        [`PUT catalog/admin/attributes/${id(1)}`]: () =>
          ok({
            attribute: { id: id(1), code: 'attr-1', status: 'active', version: 2, revisionNo: 3 },
            request: { id: 'r1', number: 31 },
          }),
      });
      mount({ canEdit: true, initialId: id(1) });
      const panel = await screen.findByRole('region', { name: 'Attribute details' });
      await within(panel).findByRole('heading', { name: 'Attribute 1' });
      fireEvent.click(within(panel).getByRole('button', { name: 'Edit' }));
      const form = within(panel).getByRole('form', { name: 'Edit attribute' });
      touchHelp(form);
      return form;
    };

    it('shows no note field and sends none when the save is not reviewed', async () => {
      const form = await open({ review: { reviewed: false, risk: 'low' } });
      expect(within(form).queryByLabelText('Note for reviewers')).toBeNull();
      fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
      await expectToast('Attribute saved.');
      expect('note' in (writes('PUT')[0]?.body as object)).toBe(false);
    });

    it('requires a trimmed note when reviewed, and says the change was sent for review', async () => {
      const form = await open({ review: { reviewed: true, risk: 'medium' } });
      fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
      expect(writes('PUT')).toHaveLength(0);
      fireEvent.change(within(form).getByLabelText('Note for reviewers'), {
        target: { value: '  Made it clearer  ' },
      });
      fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
      await expectToast('Sent for review (SR-31)', 'info');
      expect(writes('PUT')[0]?.body).toMatchObject({ note: 'Made it clearer' });
    });

    it('shows a 400 on note on the note field', async () => {
      const form = await open({ review: { reviewed: true, risk: 'medium' } });
      serve({
        [`GET catalog/admin/attributes/${id(1)}`]: ok(detail(locales, 1)),
        [`PUT catalog/admin/attributes/${id(1)}`]: {
          ok: false,
          failure: {
            status: 400,
            code: 'validation.failed',
            details: { fields: [{ path: 'note', code: 'required' }] },
          },
        },
      });
      fireEvent.change(within(form).getByLabelText('Note for reviewers'), {
        target: { value: 'Why' },
      });
      fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
      expect(await within(form).findByText(/The note was refused/)).toBeTruthy();
    });
  });

  it('points a refused value label at its row, and keeps a saved value from being removed', async () => {
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1)])),
      [`GET catalog/admin/attributes/${id(1)}`]: ok(detail(locales, 1, { status: 'draft' })),
      [`PUT catalog/admin/attributes/${id(1)}`]: {
        ok: false,
        failure: {
          status: 422,
          code: 'attribute-definition.text-invalid',
          details: { fields: [{ path: `options.hot.labels.${locales.default}`, code: 'invalid' }] },
        },
      },
    });
    mount({ canEdit: true, initialId: id(1) });
    const panel = await screen.findByRole('region', { name: 'Attribute details' });
    fireEvent.click(await within(panel).findByRole('button', { name: 'Edit' }));
    const form = within(panel).getByRole('form', { name: 'Edit attribute' });
    expect(within(form).queryByRole('button', { name: 'Remove' })).toBeNull();
    fireEvent.click(within(form).getByRole('button', { name: 'Move value 2 up' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
    expect(await within(form).findByText(/^Use plain text only/)).toBeTruthy();
    const field = within(form).getAllByRole('textbox', { name: /^Value 1 in/ })[0]!;
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(
      (writes('PUT')[0]?.body as { options: { code: string }[] }).options.map((o) => o.code),
    ).toEqual(['hot', 'mild']);
  });

  it('publishes a draft after confirming', async () => {
    let published = false;
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1, { status: 'draft' })])),
      [`GET catalog/admin/attributes/${id(1)}`]: () =>
        ok(detail(locales, 1, { status: published ? 'active' : 'draft' })),
      [`POST catalog/admin/attributes/${id(1)}/publish`]: () => {
        published = true;
        return ok({
          attribute: { id: id(1), code: 'attr-1', status: 'active', version: 2, revisionNo: 1 },
        });
      },
    });
    mount({ canEdit: true, initialId: id(1) });
    const panel = await screen.findByRole('region', { name: 'Attribute details' });
    fireEvent.click(await within(panel).findByRole('button', { name: 'Publish' }));
    const dialog = await screen.findByRole('dialog', { name: 'Publish Attribute 1?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));
    await expectToast('Attribute published.');
    expect(writes('POST').map((w) => [w.path, w.body, w.csrf])).toEqual([
      [`catalog/admin/attributes/${id(1)}/publish`, { version: 1 }, 'csrf-1'],
    ]);
    await waitFor(() =>
      expect(within(panel).queryByRole('button', { name: 'Publish' })).toBeNull(),
    );
  });

  it('turns a claim word found on publish into the editor, on the refused language', async () => {
    const tag = other ?? locales.default;
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1, { status: 'draft' })])),
      [`GET catalog/admin/attributes/${id(1)}`]: ok(
        detail(locales, 1, {
          status: 'draft',
          names: { [locales.default]: 'Attribute 1', [tag]: 'Attribute 1' },
        }),
      ),
      [`POST catalog/admin/attributes/${id(1)}/publish`]: {
        ok: false,
        failure: {
          status: 422,
          code: 'attribute.claim-word',
          details: { fields: [{ path: `names.${tag}`, code: 'claim-word' }] },
        },
      },
    });
    mount({ canEdit: true, initialId: id(1) });
    const panel = await screen.findByRole('region', { name: 'Attribute details' });
    fireEvent.click(await within(panel).findByRole('button', { name: 'Publish' }));
    const dialog = await screen.findByRole('dialog', { name: 'Publish Attribute 1?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));
    expect(await within(dialog).findByText(/Edit it before publishing/)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Publish' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit attribute' }));
    const form = await within(panel).findByRole('form', { name: 'Edit attribute' });
    const name = within(form).getByRole('textbox', { name: /^Name in/ });
    expect(name.getAttribute('lang')).toBe(tag);
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(within(form).getByText(/^This text names a certification/)).toBeTruthy();
  });

  it('asks for no code on a value in another script and sends one it makes', async () => {
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1)])),
      [`GET catalog/admin/attributes/${id(1)}`]: ok(detail(locales, 1, { status: 'draft' })),
      [`PUT catalog/admin/attributes/${id(1)}`]: ok({
        attribute: { id: id(1), code: 'attr-1', status: 'draft', version: 2, revisionNo: 2 },
      }),
    });
    mount({ canEdit: true, initialId: id(1) });
    const panel = await screen.findByRole('region', { name: 'Attribute details' });
    fireEvent.click(await within(panel).findByRole('button', { name: 'Edit' }));
    const form = within(panel).getByRole('form', { name: 'Edit attribute' });
    fireEvent.click(within(form).getByRole('button', { name: 'Add value' }));
    fireEvent.change(within(form).getAllByRole('textbox', { name: /^Value 3 in/ })[0]!, {
      target: { value: '小' },
    });
    expect(
      within(form)
        .getByRole('textbox', { name: /^Code of value 3/ })
        .getAttribute('placeholder'),
    ).toBe('made automatically');
    fireEvent.click(within(form).getByRole('button', { name: 'Add value' }));
    fireEvent.change(within(form).getAllByRole('textbox', { name: /^Value 4 in/ })[0]!, {
      target: { value: '中' },
    });
    fireEvent.change(within(form).getByRole('textbox', { name: /^Code of value 4/ }), {
      target: { value: 'medium' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
    await expectToast('Attribute saved.');
    const options = (writes('PUT')[0]?.body as { options: { code?: string }[] }).options;
    expect(options.map((o) => o.code)).toEqual(['mild', 'hot', 'value-1', 'medium']);
  });

  it('keeps a refusal on its value when the values move after it', async () => {
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1)])),
      [`GET catalog/admin/attributes/${id(1)}`]: ok(detail(locales, 1, { status: 'draft' })),
      [`PUT catalog/admin/attributes/${id(1)}`]: {
        ok: false,
        failure: {
          status: 422,
          code: 'attribute.claim-word',
          details: {
            fields: [{ path: `options[1].labels.${locales.default}`, code: 'claim-word' }],
          },
        },
      },
    });
    mount({ canEdit: true, initialId: id(1) });
    const panel = await screen.findByRole('region', { name: 'Attribute details' });
    fireEvent.click(await within(panel).findByRole('button', { name: 'Edit' }));
    const form = within(panel).getByRole('form', { name: 'Edit attribute' });
    touchHelp(form);
    fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
    await within(form).findByText(/^This text names a certification/);
    fireEvent.click(within(form).getByRole('button', { name: 'Move value 2 up' }));
    const first = within(form).getAllByRole('textbox', { name: /^Value 1 in/ })[0]!;
    expect((first as HTMLInputElement).value).toBe('Hot');
    expect(first.getAttribute('aria-invalid')).toBe('true');
    const second = within(form).getAllByRole('textbox', { name: /^Value 2 in/ })[0]!;
    expect(second.getAttribute('aria-invalid')).not.toBe('true');
  });

  it('keeps focus where the admin types or moves a value while errors show', async () => {
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1)])),
      [`GET catalog/admin/attributes/${id(1)}`]: ok(detail(locales, 1, { status: 'draft' })),
    });
    mount({ canEdit: true, initialId: id(1) });
    const panel = await screen.findByRole('region', { name: 'Attribute details' });
    fireEvent.click(await within(panel).findByRole('button', { name: 'Edit' }));
    const form = within(panel).getByRole('form', { name: 'Edit attribute' });
    const name = within(form).getAllByRole('textbox', { name: /^Name in/ })[0]!;
    const label = within(form).getAllByRole('textbox', { name: /^Value 2 in/ })[0]!;
    fireEvent.change(name, { target: { value: '' } });
    fireEvent.change(label, { target: { value: '' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(document.activeElement).toBe(name));
    label.focus();
    fireEvent.change(label, { target: { value: 'H' } });
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(document.activeElement).toBe(label);
    expect(name.getAttribute('aria-invalid')).toBe('true');
    fireEvent.click(within(form).getByRole('button', { name: 'Move value 2 up' }));
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('aria-label')).toBe('Move value 1 down'),
    );
  });

  it('moves focus to the next value, or to Add value, after removing one', async () => {
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1)])),
      [`GET catalog/admin/attributes/${id(1)}`]: ok(detail(locales, 1, { status: 'draft' })),
    });
    mount({ canEdit: true, initialId: id(1) });
    const panel = await screen.findByRole('region', { name: 'Attribute details' });
    fireEvent.click(await within(panel).findByRole('button', { name: 'Edit' }));
    const form = within(panel).getByRole('form', { name: 'Edit attribute' });
    fireEvent.click(within(form).getByRole('button', { name: 'Add value' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Add value' }));
    fireEvent.change(within(form).getAllByRole('textbox', { name: /^Value 4 in/ })[0]!, {
      target: { value: 'Last' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Remove value 3' }));
    await agree();
    await waitFor(() =>
      expect((document.activeElement as HTMLInputElement | null)?.value).toBe('Last'),
    );
    expect(within(form).getByText('Value removed.')).toBeTruthy();
    fireEvent.click(within(form).getByRole('button', { name: 'Remove value 3' }));
    await agree();
    await waitFor(() =>
      expect(document.activeElement).toBe(within(form).getByRole('button', { name: 'Add value' })),
    );
  });

  it('discards a draft after confirming', async () => {
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1, { status: 'draft' })])),
      [`GET catalog/admin/attributes/${id(1)}`]: ok(detail(locales, 1, { status: 'draft' })),
      [`POST catalog/admin/attributes/${id(1)}/discard`]: ok({
        attribute: { id: id(1), code: 'attr-1', status: 'archived', version: 2, revisionNo: 1 },
      }),
    });
    mount({ canEdit: true, initialId: id(1) });
    const panel = await screen.findByRole('region', { name: 'Attribute details' });
    fireEvent.click(await within(panel).findByRole('button', { name: 'Discard draft' }));
    const dialog = await screen.findByRole('dialog', { name: 'Discard Attribute 1?' });
    // Unreviewed: the discard's own, final wording.
    expect(within(dialog).getByText(/can never be published/)).toBeTruthy();
    expect(within(dialog).queryByText(/Nothing changes until/)).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Send for approval' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Discard draft' }));
    await expectToast('Draft discarded.');
    expect(writes('POST')[0]?.path).toBe(`catalog/admin/attributes/${id(1)}/discard`);
  });

  it('asks for a note before a discard waits for approval, and keeps the draft (system requests)', async () => {
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1, { status: 'draft' })])),
      [`GET catalog/admin/attributes/${id(1)}`]: ok(
        detail(locales, 1, { status: 'draft', review: { reviewed: true, risk: 'low' } }),
      ),
      [`POST catalog/admin/attributes/${id(1)}/discard`]: {
        ok: true,
        status: 202,
        body: { request: { id: 'r3', number: 52 } },
      },
    });
    mount({ canEdit: true, initialId: id(1) });
    const panel = await screen.findByRole('region', { name: 'Attribute details' });
    fireEvent.click(await within(panel).findByRole('button', { name: 'Discard draft' }));
    const dialog = await screen.findByRole('dialog', { name: 'Discard Attribute 1?' });
    // It only files a request: the wording says so, and promises nothing final.
    expect(
      within(dialog).getByText(
        'Nothing changes until another admin approves it in Admin Inbox > System requests.',
      ),
    ).toBeTruthy();
    expect(
      within(dialog).getByText(/If another admin approves, the draft is archived/),
    ).toBeTruthy();
    expect(within(dialog).queryByText(/can never be published/)).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Discard draft' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send for approval' }));
    expect(await within(dialog).findByText(/Write a note for the reviewers/)).toBeTruthy();
    expect(writes('POST')).toHaveLength(0);
    fireEvent.change(within(dialog).getByLabelText('Note for reviewers'), {
      target: { value: 'Made by mistake' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send for approval' }));
    await expectToast('Sent for approval (SR-52)', 'info');
    expect(writes('POST')[0]?.body).toEqual({ version: 1, note: 'Made by mistake' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  const relaxation = (n: number, mine: boolean): OpenRelaxation => ({
    id: id(800 + n),
    version: 1,
    kind: 'clear-material',
    attribute: {
      id: id(n),
      code: `attr-${n}`,
      names: { [locales.default]: `Attribute ${n}` },
      version: 2,
    },
    mine,
    requestedByAccountId: id(mine ? 900 : 901),
    requestedAt: '2026-11-02T10:00:00.000Z',
    expiresAt: '2026-11-05T10:00:00.000Z',
    allowedActions: mine
      ? {
          confirm: { allowed: false, reason: 'relaxation.same-admin' },
          cancel: { allowed: true },
        }
      : {
          confirm: { allowed: true },
          cancel: { allowed: false, reason: 'relaxation.not-requester' },
        },
  });

  it('asks a second admin to turn off Material; nothing changes until it is confirmed', async () => {
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1, { material: true })])),
      [`GET catalog/admin/attributes/${id(1)}`]: ok(
        detail(locales, 1, { material: true, version: 2 }),
      ),
      [`POST catalog/admin/attributes/${id(1)}/relaxation-requests`]: ok({
        request: { id: id(801), attributeId: id(1), kind: 'clear-material', status: 'open' },
      }),
    });
    mount({ canEdit: true, initialId: id(1) });
    const panel = await screen.findByRole('region', { name: 'Attribute details' });
    fireEvent.click(await within(panel).findByRole('button', { name: 'More' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Turn off Material…' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Ask to turn off Material for Attribute 1?',
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send request' }));
    await expectToast(
      'Request sent. A different administrator can confirm it under Waiting for you.',
    );
    expect(writes('POST').map((w) => [w.path, w.body, w.csrf])).toEqual([
      [
        `catalog/admin/attributes/${id(1)}/relaxation-requests`,
        { version: 2, kind: 'clear-material' },
        'csrf-1',
      ],
    ]);
  });

  it('says when a request is already open, and offers no request for a non-material attribute', async () => {
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1, { material: true })])),
      [`GET catalog/admin/attributes/${id(1)}`]: ok(detail(locales, 1, { material: true })),
      [`GET catalog/admin/attributes/${id(2)}`]: ok(detail(locales, 2)),
      [`POST catalog/admin/attributes/${id(1)}/relaxation-requests`]: refuse(
        409,
        'relaxation.already-open',
      ),
      'GET catalog/admin/attribute-relaxations': ok({ requests: [] }),
    });
    const spy = spyOnAssign();
    mount({ canEdit: true, initialId: id(1) });
    const panel = await screen.findByRole('region', { name: 'Attribute details' });
    fireEvent.click(await within(panel).findByRole('button', { name: 'More' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Turn off Material…' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send request' }));
    expect(
      await within(dialog).findByText(
        /request to turn off Material for this attribute is already open/,
      ),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Go to Waiting for you' }));
    expect(spy.assign).toHaveBeenCalledWith('/catalog/attributes?tab=waiting');
    spy.restore();
    cleanup();
    mount({ canEdit: true, initialId: id(2) });
    const plain = await screen.findByRole('region', { name: 'Attribute details' });
    await within(plain).findByRole('button', { name: 'Edit' });
    expect(within(plain).queryByRole('button', { name: 'More' })).toBeNull();
  });

  it("lists waiting requests: confirms another admin's, withdraws one's own", async () => {
    let open = [relaxation(1, false), relaxation(2, true)];
    serve({
      'GET catalog/admin/attribute-relaxations': () => ok({ requests: open }),
      [`POST catalog/admin/attribute-relaxations/${id(801)}/confirm`]: () => {
        open = open.filter((r) => r.id !== id(801));
        return ok({ request: { id: id(801), status: 'confirmed' } });
      },
      [`POST catalog/admin/attribute-relaxations/${id(802)}/cancel`]: () => {
        open = open.filter((r) => r.id !== id(802));
        return ok({ request: { id: id(802), status: 'cancelled' } });
      },
    });
    mount({ canEdit: true, initialTab: 'waiting' });
    const list = await screen.findByRole('region', {
      name: 'Requests waiting for a second administrator',
    });
    const rows = await within(list).findAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText('Attribute 1')).toBeTruthy();
    expect(within(rows[1]!).getByText('Your request')).toBeTruthy();
    // Another admin's request can be confirmed, not withdrawn; your own can be withdrawn, not confirmed.
    fireEvent.click(within(rows[0]!).getByRole('button', { name: 'Actions for Attribute 1' }));
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'Open attribute',
      'Confirm…',
    ]);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    fireEvent.click(within(rows[1]!).getByRole('button', { name: 'Actions for Attribute 2' }));
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'Open attribute',
      'Withdraw…',
    ]);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });

    await pickAction('Actions for Attribute 1', 'Confirm…');
    const confirm = await screen.findByRole('dialog', {
      name: 'Turn off Material for Attribute 1?',
    });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Confirm' }));
    await expectToast('Material turned off.');

    await within(list).findAllByRole('listitem');
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1));
    await pickAction('Actions for Attribute 2', 'Withdraw…');
    const withdraw = await screen.findByRole('dialog', {
      name: 'Withdraw your request for Attribute 2?',
    });
    fireEvent.click(within(withdraw).getByRole('button', { name: 'Withdraw' }));
    await expectToast('Request withdrawn.');
    // The row whose button opened the dialog is gone: focus is on the list, not lost.
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('aria-label')).toBe(
        'Requests waiting for a second administrator',
      ),
    );
    expect(await screen.findByText('Nothing is waiting for you.')).toBeTruthy();
    expect(writes('POST').map((w) => [w.path, w.body, w.csrf])).toEqual([
      [`catalog/admin/attribute-relaxations/${id(801)}/confirm`, { version: 1 }, 'csrf-1'],
      [`catalog/admin/attribute-relaxations/${id(802)}/cancel`, { version: 1 }, 'csrf-1'],
    ]);
  });

  it('says a request expired and reloads the list; opens the attribute from a request', async () => {
    serve({
      'GET catalog/admin/attribute-relaxations': ok({ requests: [relaxation(1, false)] }),
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1, { material: true })])),
      [`GET catalog/admin/attributes/${id(1)}`]: ok(detail(locales, 1, { material: true })),
      [`POST catalog/admin/attribute-relaxations/${id(801)}/confirm`]: refuse(
        409,
        'relaxation.expired',
      ),
    });
    mount({ canEdit: true, initialTab: 'waiting' });
    await pickAction('Actions for Attribute 1', 'Confirm…');
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    expect(await within(dialog).findByText(/This request expired/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(calls('catalog/admin/attribute-relaxations')).toHaveLength(2));
    const spy = spyOnAssign();
    await pickAction('Actions for Attribute 1', 'Open attribute');
    expect(spy.assign).toHaveBeenCalledWith(`/catalog/attributes/${id(1)}`);
    spy.restore();
  });

  it('reads no requests without catalog.attribute.edit, and retries a failed list', async () => {
    let fail = true;
    serve({
      'GET catalog/admin/attribute-relaxations': () =>
        fail ? refuse(500, 'x') : ok({ requests: [] }),
    });
    mount({ canEdit: false, initialTab: 'waiting' });
    expect(screen.getByText('Nothing is waiting for you.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    cleanup();
    mount({ canEdit: true, initialTab: 'waiting' });
    expect(await screen.findByText('We could not load the requests.')).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Nothing is waiting for you.')).toBeTruthy();
  });

  it('offers no Add, Edit or Publish without catalog.attribute.edit', async () => {
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1, { status: 'draft' })])),
      [`GET catalog/admin/attributes/${id(1)}`]: ok(detail(locales, 1, { status: 'draft' })),
    });
    mount({ initialId: id(1) });
    const panel = await screen.findByRole('region', { name: 'Attribute details' });
    await within(panel).findByRole('heading', { name: 'Attribute 1' });
    expect(screen.queryByRole('button', { name: 'Add attribute' })).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(within(panel).queryByRole('button', { name: 'Publish' })).toBeNull();
  });

  it('offers no Turn off Material without catalog.attribute.edit, nor on a draft', async () => {
    serve({
      'GET catalog/admin/attributes?': ok(page(locales, [row(locales, 1, { material: true })])),
      [`GET catalog/admin/attributes/${id(1)}`]: ok(detail(locales, 1, { material: true })),
      [`GET catalog/admin/attributes/${id(2)}`]: ok(
        detail(locales, 2, { material: true, status: 'draft' }),
      ),
    });
    mount({ initialId: id(1) });
    const panel = await screen.findByRole('region', { name: 'Attribute details' });
    await within(panel).findByRole('heading', { name: 'Attribute 1' });
    expect(within(panel).queryByRole('button', { name: 'More' })).toBeNull();
    cleanup();
    mount({ canEdit: true, initialId: id(2) });
    const draft = await screen.findByRole('region', { name: 'Attribute details' });
    await within(draft).findByRole('button', { name: 'Publish' });
    expect(within(draft).queryByRole('button', { name: 'More' })).toBeNull();
  });

  it('sends a signed-out admin to the session-ended page from Waiting for you', async () => {
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...original, assign, pathname: original.pathname, search: original.search },
    });
    try {
      serve({ 'GET catalog/admin/attribute-relaxations': refuse(401, 'auth.required') });
      mount({ canEdit: true, initialTab: 'waiting' });
      await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
      cleanup();
      assign.mockClear();
      serve({
        'GET catalog/admin/attribute-relaxations': ok({ requests: [relaxation(1, false)] }),
        [`POST catalog/admin/attribute-relaxations/${id(801)}/confirm`]: refuse(
          401,
          'auth.required',
        ),
      });
      mount({ canEdit: true, initialTab: 'waiting' });
      await pickAction('Actions for Attribute 1', 'Confirm…');
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
  });

  it('sends a signed-out admin to the session-ended page', async () => {
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...original, assign, pathname: original.pathname, search: original.search },
    });
    try {
      serve({ 'GET catalog/admin/attributes?': refuse(401, 'auth.required') });
      mount();
      await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
  });
});

/** A change to the help text, so the save bar shows (it shows only with an unsaved change). */
const touchHelp = (form: HTMLElement) =>
  fireEvent.change(within(form).getAllByRole('textbox', { name: /^Help text in/ })[0]!, {
    target: { value: 'Shown next to the field.' },
  });

describe('history change lines', () => {
  it('reads every field the API names, and keeps an unknown one by its name', () => {
    const line = (field: string) => changeLineOf({ field, before: null, after: null }, [], 'en-AU');
    expect(line('name.fa-IR')).toEqual({ key: 'name', language: 'Persian' });
    expect(
      changeLineOf({ field: 'name.en-AU', before: null, after: null }, ['en-AU', 'en-US'], 'en-AU'),
    ).toEqual({ key: 'name', language: 'English (Australia)' });
    expect(line('option.hot.removed')).toEqual({ key: 'option-removed', code: 'hot' });
    expect(line('material')).toEqual({ key: 'material' });
    expect(line('isVariantOption')).toEqual({ key: 'variant' });
    expect(line('bounds.maxLength')).toEqual({ key: 'bound', bound: 'maxLength' });
    expect(line('measure.defaultUnit')).toEqual({ key: 'measure', setting: 'defaultUnit' });
    expect(line('option.extra.hot.added')).toEqual({ key: 'option-added', code: 'extra.hot' });
    expect(line('option.hot.label.ja-JP')).toEqual({
      key: 'option-label',
      code: 'hot',
      language: 'Japanese',
    });
    expect(line('option.hot.active')).toEqual({ key: 'option-active', code: 'hot' });
    expect(line('option.hot.position')).toEqual({ key: 'option-position', code: 'hot' });
    expect(line('help.fa-IR')).toEqual({ key: 'help', language: 'Persian' });
    expect(line('showOnProductPage')).toEqual({ key: 'show-on-product-page' });
    expect(line('canBeFilter')).toEqual({ key: 'can-be-filter' });
    expect(line('internalNote')).toEqual({ key: 'internal-note' });
    expect(line('weird')).toEqual({ key: 'other', field: 'weird' });
  });
});
