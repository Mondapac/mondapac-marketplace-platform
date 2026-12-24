// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from '@mondapac/ui';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../api/client.ts';
import {
  BRAND_LANGUAGES,
  BRAND_TEXT_PARTS,
  NO_SPELLING_COUNTS,
} from '../../test/brand-fixtures.ts';
import { expectNoToast, expectToast } from '../../test/toast-spy.ts';
import { BrandArchiveDialog, type ArchiveRow } from './brand-archive-dialog.tsx';
import { mergesByEntry } from './brand-history.tsx';
import { BrandMergeDialog } from './brand-merge-dialog.tsx';
import { BrandPage } from './brand-page.tsx';
import type { BrandDetail, BrandMerge, MergeImpact } from './types.ts';

// Brands upgrade 2.5: the impact box, Undo (toast, header, Status, History), the merged brand's
// page, Archive with its two ways, and Restore with its refusal.

const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh }),
}));

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const ok = (body: unknown): ApiResult<unknown> => ({ ok: true, status: 200, body });
const refuse = (status: number, code: string, details?: object): ApiResult<unknown> => ({
  ok: false,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});

type Handler = ApiResult<unknown> | ((body: unknown) => ApiResult<unknown>);
/** The longest registered prefix of `METHOD path` answers; anything else fails the test. */
function serve(routes: Record<string, Handler>) {
  call.mockImplementation((method, path, body) => {
    const key = `${method} ${path}`;
    const hit = Object.keys(routes)
      .filter((route) => key.startsWith(route))
      .sort((a, b) => b.length - a.length)[0];
    const handler = hit === undefined ? undefined : routes[hit];
    if (handler === undefined) throw new Error(`unexpected call ${key}`);
    return Promise.resolve((typeof handler === 'function' ? handler(body) : handler) as never);
  });
}
const posts = () => call.mock.calls.filter(([method]) => method === 'POST');

const show = (node: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );

const picked = {
  id: id(2),
  slug: 'al-noor-foods',
  name: 'Al Noor Foods',
  status: 'active',
  logoImageId: null,
  productCount: 9,
};
const source = (n: number, over: object = {}): MergeImpact['sources'][number] => ({
  id: id(n),
  name: `Source ${n}`,
  slug: `source-${n}`,
  status: 'active',
  products: 5,
  sellers: 2,
  productsLinked: 0,
  spellings: [`Source ${n}`],
  redirect: { from: `source-${n}`, to: 'al-noor-foods' },
  refusal: null,
  repeat: false,
  content: { sliders: [], showcases: [] },
  ...over,
});
const impact = (over: Partial<MergeImpact> = {}): MergeImpact => ({
  target: { id: id(2), name: 'Al Noor Foods', slug: 'al-noor-foods', status: 'active' },
  sources: [source(1)],
  totals: {
    products: 11,
    sellers: 2,
    productsLinked: 0,
    spellings: 1,
    duplicatesClosed: 0,
    redirects: 1,
    content: { sliders: 0, showcases: 0, menuPages: 0 },
  },
  undoDays: 30,
  ...over,
});
const IMPACT = `GET catalog/admin/brands/${id(2)}/merge-impact`;
const BULK = 'POST catalog/admin/brands/bulk';
const undoRoute = (n: number) => `POST catalog/admin/brands/merges/${id(n)}/undo`;
const undone = (n: number, over: object = {}) =>
  ok({
    mergeId: id(n),
    productsBack: 9,
    productsKept: 0,
    brandBack: true,
    source: { name: `Source ${n - 800}` },
    target: { name: 'Al Noor Foods' },
    ...over,
  });
const bulk = (counts: object, over: object = {}) =>
  ok({
    action: 'merge',
    counts: { done: 0, skipped: 0, failed: 0, ...counts },
    results: [],
    ...over,
  });

/** Presses the action of the newest success toast that has one. */
function pressToastAction(label: string) {
  const action = vi
    .mocked(toast.success)
    .mock.calls.map(([, options]) => options?.action)
    .findLast((each) => each !== undefined);
  expect(action?.label).toBe(label);
  action?.onClick();
}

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

describe('the merge dialog', () => {
  const onClose = vi.fn();
  const onFinished = vi.fn();
  const mount = (rows: readonly number[], initialTargetId = id(2)) =>
    show(
      <BrandMergeDialog
        rows={rows.map((n) => ({ id: id(n), name: `Source ${n}`, version: 3 }))}
        initialTargetId={initialTargetId}
        csrfToken="csrf-1"
        onClose={onClose}
        onFinished={onFinished}
      />,
    );
  const lookup = { 'GET catalog/admin/brands?': ok({ items: [picked], total: 1 }) };
  const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

  it('tells what a merge does before it can be confirmed', async () => {
    const named = (n: number, name: string) => ({ id: id(n), name });
    serve({
      ...lookup,
      [IMPACT]: ok(
        impact({
          sources: [
            source(1, {
              spellings: ['Al-Noor Foods', 'AL NOOR'],
              content: { sliders: [named(61, 'Home')], showcases: [] },
            }),
          ],
          totals: {
            products: 11,
            sellers: 2,
            productsLinked: 0,
            spellings: 2,
            duplicatesClosed: 1,
            redirects: 1,
            // The caller may not see the showcase's name: it is only counted.
            content: { sliders: 1, showcases: 1, menuPages: 1 },
          },
        }),
      ),
    });
    mount([1]);
    expect(button('Merge brand').disabled).toBe(true);
    const box = await screen.findByRole('region', { name: 'What happens' });
    expect(
      within(box)
        .getAllByRole('listitem')
        .map((line) => line.textContent),
    ).toEqual([
      '11 products from 2 sellers in this Market move to Al Noor Foods.',
      '“Al-Noor Foods”, “AL NOOR” are kept as other spellings, so search still finds them.',
      '1 entry in Duplicates is closed.',
      'On the site, 1 slider (“Home”), 1 showcase, the brand page’s own menu will show Al Noor Foods.',
      '/brands/source-1 forwards to /brands/al-noor-foods.',
      'You can undo this for 30 days.',
    ]);
    expect(button('Merge brand').disabled).toBe(false);
  });

  it('says which products a proposal brings, never that nothing moves', async () => {
    const totals = { ...impact().totals, products: 0, sellers: 0, productsLinked: 4 };
    const proposal = source(1, { status: 'draft', products: 0, productsLinked: 4 });
    serve({ ...lookup, [IMPACT]: ok(impact({ sources: [proposal], totals })) });
    mount([1]);
    const box = await screen.findByRole('region', { name: 'What happens' });
    expect(box.textContent).toContain(
      '4 published products with no brand that name “Source 1” are linked to Al Noor Foods.',
    );
    expect(box.textContent).not.toContain('No products in this Market move.');
    cleanup();
    // A proposal that nobody's products name: nothing moves and nothing is linked.
    const none = { ...totals, productsLinked: 0 };
    const unused = source(1, { status: 'draft', products: 0 });
    serve({ ...lookup, [IMPACT]: ok(impact({ sources: [unused], totals: none })) });
    mount([1]);
    expect(await screen.findByText('No products in this Market move.')).toBeTruthy();
    expect(screen.queryByText(/are linked to/)).toBeNull();
  });

  it('says that the site content is unknown when it could not be read, never zero', async () => {
    serve({
      ...lookup,
      [IMPACT]: ok(impact({ totals: { ...impact().totals, content: null } })),
    });
    mount([1]);
    expect(
      await screen.findByText(/sliders, showcases and menus .* could not be read/),
    ).toBeTruthy();
  });

  it('keeps the merge off when the preview fails, and reads it again on request', async () => {
    let answer: ApiResult<unknown> = refuse(503, 'access.unavailable');
    serve({ ...lookup, [IMPACT]: () => answer });
    mount([1]);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(button('Merge brand').disabled).toBe(true);
    answer = ok(impact());
    fireEvent.click(retry);
    await waitFor(() => expect(button('Merge brand').disabled).toBe(false));
  });

  it('leaves an archived brand out and names it', async () => {
    serve({
      ...lookup,
      [IMPACT]: ok(
        impact({ sources: [source(1), source(3, { refusal: 'brand.merge-source-archived' })] }),
      ),
      [BULK]: bulk({ done: 1 }, { mergeIds: [id(801)], productsMoved: 11 }),
    });
    mount([1, 3]);
    expect(await screen.findByText('“Source 3” is already archived and is left out.')).toBeTruthy();
    fireEvent.click(button('Merge brand'));
    await expectToast('Merged into Al Noor Foods · 11 products moved');
    expect(posts()[0]?.[2]).toEqual({
      action: 'merge',
      items: [{ id: id(1), version: 3 }],
      targetBrandId: id(2),
    });
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('takes every merge of a bulk merge back with one Undo, the last first', async () => {
    serve({
      ...lookup,
      [IMPACT]: ok(impact({ sources: [source(1), source(3)] })),
      [BULK]: bulk({ done: 2 }, { mergeIds: [id(801), id(803)], productsMoved: 18 }),
      [undoRoute(801)]: undone(801),
      [undoRoute(803)]: undone(803, { productsBack: 7 }),
    });
    mount([1, 3]);
    await screen.findByRole('region', { name: 'What happens' });
    fireEvent.click(button('Merge 2 brands'));
    await expectToast('2 brands merged into Al Noor Foods · 18 products moved');
    pressToastAction('Undo');
    await expectToast('2 merges undone. 16 products are back.');
    expect(
      posts()
        .slice(1)
        .map(([, path]) => path),
    ).toEqual([
      `catalog/admin/brands/merges/${id(803)}/undo`,
      `catalog/admin/brands/merges/${id(801)}/undo`,
    ]);
    // The screen is read again after the merge and after its Undo.
    expect(onFinished).toHaveBeenCalledTimes(2);
  });

  it('says how many of a bulk Undo went through, and why one did not', async () => {
    serve({
      ...lookup,
      [IMPACT]: ok(impact({ sources: [source(1), source(3)] })),
      [BULK]: bulk({ done: 2 }, { mergeIds: [id(801), id(803)], productsMoved: 18 }),
      [undoRoute(801)]: undone(801),
      [undoRoute(803)]: refuse(409, 'brand-merge.later-merge-first', {
        later: { mergeId: id(810), brandId: id(9) },
      }),
    });
    mount([1, 3]);
    await screen.findByRole('region', { name: 'What happens' });
    fireEvent.click(button('Merge 2 brands'));
    await expectToast(/2 brands merged/);
    pressToastAction('Undo');
    await expectToast('1 of 2 merges undone', 'error');
    const [text, options] = vi.mocked(toast.error).mock.calls[0]!;
    expect(text).toMatch(/^Undo the later merge first/);
    expect(options?.action?.label).toBe('Open the later merge');
  });

  it('tells the brands that were skipped before it closes, then offers Undo for the rest', async () => {
    serve({
      ...lookup,
      [IMPACT]: ok(impact({ sources: [source(1), source(3)] })),
      [BULK]: bulk(
        { done: 1, skipped: 1 },
        {
          mergeIds: [id(801)],
          productsMoved: 5,
          results: [
            { id: id(1), outcome: 'done' },
            { id: id(3), outcome: 'skipped', reason: 'conflict.stale' },
          ],
        },
      ),
    });
    mount([1, 3]);
    await screen.findByRole('region', { name: 'What happens' });
    fireEvent.click(button('Merge 2 brands'));
    expect(await screen.findByText('Source 3')).toBeTruthy();
    expectNoToast();
    expect(onFinished).not.toHaveBeenCalled();
    fireEvent.click(button('Close'));
    await expectToast('Merged into Al Noor Foods · 5 products moved');
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it('takes at most 50 brands and does not ask the server for more', async () => {
    serve(lookup);
    mount(Array.from({ length: 51 }, (_, index) => index + 10));
    expect(await screen.findByText('Choose up to 50 brands at a time.')).toBeTruthy();
    expect(call.mock.calls.some(([, path]) => path.includes('merge-impact'))).toBe(false);
  });
});

describe('the Archive dialog', () => {
  const COUNT = 'GET catalog/admin/brands/archive-impact';
  const counted = (products: number, sellers: number) =>
    ok({ brands: [], totals: { products, sellers } });
  const row = (n: number, over: Partial<ArchiveRow> = {}): ArchiveRow => ({
    id: id(n),
    name: `Source ${n}`,
    version: 3,
    status: 'active',
    ...over,
  });
  const onDone = vi.fn();
  const onFinished = vi.fn();
  const mount = (rows: readonly ArchiveRow[]) =>
    show(
      <BrandArchiveDialog
        rows={rows}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onDone={onDone}
        onFinished={onFinished}
      />,
    );

  it('asks once for every ticked brand, and opens Merge for the products that move', async () => {
    serve({
      [COUNT]: counted(14, 3),
      'GET catalog/admin/brands?': ok({ items: [picked], total: 1 }),
    });
    mount([row(1), row(3), row(4, { status: 'archived' })]);
    expect(
      await screen.findByText(/They have 14 products from 3 sellers in this Market/),
    ).toBeTruthy();
    // An archived brand is not counted again.
    expect(call.mock.calls[0]?.[1]).toBe(
      `catalog/admin/brands/archive-impact?brandIds=${id(1)},${id(3)}`,
    );
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Move them/ }).checked).toBe(true);
    // The reason belongs to an archive, not to a merge.
    expect(screen.queryByLabelText(/Reason/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Choose a brand…' }));
    expect(await screen.findByRole('dialog', { name: 'Merge 2 brands into one?' })).toBeTruthy();
    expect(posts()).toHaveLength(0);
  });

  it('leaves the products without a brand when asked to', async () => {
    serve({ [COUNT]: counted(14, 3), [BULK]: bulk({ done: 1 }) });
    mount([row(1)]);
    fireEvent.click(await screen.findByRole('radio', { name: /Leave them without a brand/ }));
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: ' Closed ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Archive brand' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(1));
    expect(posts()[0]?.[2]).toEqual({
      action: 'archive',
      items: [{ id: id(1), version: 3 }],
      products: 'unlink',
      reason: 'Closed',
    });
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it('archives a brand without products directly, and explains products that came meanwhile', async () => {
    serve({
      [COUNT]: counted(0, 0),
      [BULK]: bulk(
        { skipped: 1 },
        { results: [{ id: id(1), outcome: 'skipped', reason: 'brand.products-choice-required' }] },
      ),
    });
    mount([row(1)]);
    expect(await screen.findByText(/It has no products in this Market/)).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Archive brand' }));
    expect(await screen.findByText(/1 brand got products meanwhile/)).toBeTruthy();
    // No choice was made for the admin.
    expect(posts()[0]?.[2]).not.toHaveProperty('products');
    expect(onDone).not.toHaveBeenCalled();
  });

  it('does not archive while the products are not counted', async () => {
    serve({ [COUNT]: refuse(503, 'access.unavailable') });
    mount([row(1)]);
    expect(await screen.findByText(/The products could not be counted/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Archive brand' }).disabled).toBe(
      true,
    );
  });
});

describe('the page of a merged or archived brand', () => {
  const detail = (over: Partial<BrandDetail> = {}): BrandDetail => ({
    ...BRAND_TEXT_PARTS,
    texts: [],
    translations: { done: 0, total: 3 },
    id: id(1),
    slug: 'al-noor-foods-2',
    name: 'Al-Noor Foods',
    summary: null,
    originCountry: 'AU',
    logoImageId: null,
    logoAlt: null,
    headerImageId: null,
    status: 'archived',
    proposedBySellerId: null,
    approvedBy: id(900),
    mergedIntoId: id(2),
    createdAt: '2026-10-01T01:00:00.000Z',
    updatedAt: '2026-12-21T01:00:00.000Z',
    version: 5,
    aliases: [],
    ...NO_SPELLING_COUNTS,
    publishedProductCount: 0,
    sellerCount: 0,
    logo: null,
    header: null,
    proposedBySellerName: null,
    mergedIntoName: 'Al Noor Foods',
    ...over,
  });
  const ref = (n: number, name: string, status: 'active' | 'archived' = 'active') => ({
    id: id(n),
    name,
    slug: `brand-${n}`,
    status,
  });
  const merge = (over: Partial<BrandMerge> = {}): BrandMerge => ({
    mergeId: id(801),
    role: 'source',
    source: ref(1, 'Al-Noor Foods', 'archived'),
    target: ref(2, 'Al Noor Foods'),
    sourcePriorStatus: 'active',
    mergedAt: '2026-12-21T01:00:00.000Z',
    mergedBy: { displayName: 'Sara Ahmadi' },
    undoneAt: null,
    here: {
      mergedAt: '2026-12-21T01:00:00.000Z',
      undoUntil: '2027-01-20T01:00:00.000Z',
      undoneAt: null,
      returnable: { back: 9, total: 11 },
    },
    canUndo: true,
    undoBlockedBy: null,
    ...over,
  });
  const HISTORY = `GET catalog/admin/brands/${id(1)}/history`;
  const MERGES = `GET catalog/admin/brands/${id(1)}/merges`;
  const mount = (brand: BrandDetail, routes: Record<string, Handler>, canEdit = true) => {
    serve({ [HISTORY]: ok({ items: [], next: null }), [MERGES]: ok({ items: [] }), ...routes });
    return show(
      <BrandPage
        brand={brand}
        canEdit={canEdit}
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
        storefrontOrigin="https://shop.example"
        languages={BRAND_LANGUAGES}
      />,
    );
  };

  it('says where the brand went, until when Undo is there and what can come back', async () => {
    mount(detail(), { [MERGES]: ok({ items: [merge()] }), [undoRoute(801)]: undone(801) });
    expect(screen.getByText(/This brand was merged into/).textContent).toBe(
      'This brand was merged into Al Noor Foods. Its page on the site forwards there.',
    );
    expect(await screen.findByText('Merged by Sara Ahmadi, 21 Dec 2026')).toBeTruthy();
    expect(screen.getByText('Undo until 20 Jan 2027.')).toBeTruthy();
    expect(
      screen.getByText(
        '9 of 11 products can come back. 2 were published again since and stay with Al Noor Foods.',
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo merge…' }));
    const dialog = screen.getByRole('dialog', {
      name: 'Undo the merge of Al-Noor Foods into Al Noor Foods?',
    });
    expect(within(dialog).getByText(/9 of 11 products can come back/)).toBeTruthy();
    expect(posts()).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Undo merge' }));
    await expectToast('Merge undone. Source 1 has 9 products back.');
    expect(refresh).toHaveBeenCalled();
    // Never Restore for a merged brand.
    expect(screen.queryByRole('button', { name: 'Restore…' })).toBeNull();
  });

  it('sends a chained merge to the later one, without an Undo of its own', async () => {
    mount(detail(), {
      [MERGES]: ok({
        items: [merge({ canUndo: false, undoBlockedBy: { mergeId: id(810), brandId: id(9) } })],
      }),
    });
    const line = await screen.findByText(/Undo the later merge first/);
    expect(within(line).getByRole('link').getAttribute('href')).toBe(`/catalog/brands/${id(2)}`);
    expect(screen.queryByRole('button', { name: /Undo merge/ })).toBeNull();
  });

  it('says why there is no Undo: too late, an old merge, or a read that failed', async () => {
    mount(detail(), { [MERGES]: ok({ items: [merge({ canUndo: false })] }) });
    expect(await screen.findByText('The 30 days to undo this merge are over.')).toBeTruthy();
    cleanup();
    mount(detail(), {});
    expect(await screen.findByText(/older than Undo/)).toBeTruthy();
    cleanup();
    let answer: ApiResult<unknown> = refuse(503, 'access.unavailable');
    mount(detail(), { [MERGES]: () => answer });
    expect(await screen.findByText('The details of the merge could not be loaded.')).toBeTruthy();
    answer = ok({ items: [merge()] });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Undo until 20 Jan 2027.')).toBeTruthy();
  });

  it('gives a reader the facts and no Undo or Restore', async () => {
    mount(detail(), { [MERGES]: ok({ items: [merge()] }) }, false);
    expect(await screen.findByText('Undo until 20 Jan 2027.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Undo merge/ })).toBeNull();
    cleanup();
    mount(detail({ mergedIntoId: null, mergedIntoName: null }), {}, false);
    expect(screen.queryByRole('button', { name: 'Restore…' })).toBeNull();
  });

  it('offers the same Undo on the brand that took the products, in Status and History', async () => {
    const taken = merge({
      role: 'target',
      source: ref(3, 'Noor Foods Co', 'archived'),
      target: ref(1, 'Al-Noor Foods'),
    });
    mount(detail({ status: 'active', mergedIntoId: null, mergedIntoName: null }), {
      [MERGES]: ok({ items: [taken] }),
      [HISTORY]: ok({
        items: [
          {
            id: id(701),
            action: 'merged',
            at: '2026-12-21T01:00:00.040Z',
            by: { kind: 'member', displayName: 'Sara Ahmadi' },
            status: null,
            changed: [],
            counts: { sourceCount: 1, productsMoved: 11 },
            reasonGiven: null,
            proposedBySeller: null,
          },
        ],
        next: null,
      }),
    });
    expect(
      await screen.findAllByRole('button', { name: 'Undo merge of Noor Foods Co…' }),
    ).toHaveLength(1);
    fireEvent.click(screen.getByRole('tab', { name: 'History' }));
    const list = await screen.findByRole('list', { name: 'Changes to this brand' });
    const undo = within(list).getByRole('button', { name: 'Undo merge of Noor Foods Co…' });
    expect(list.textContent).toContain('Noor Foods Co was merged into this brand.');
    expect(list.textContent).toContain('9 of 11 products can come back');
    fireEvent.click(undo);
    expect(
      screen.getByRole('dialog', { name: 'Undo the merge of Noor Foods Co into Al-Noor Foods?' }),
    ).toBeTruthy();
  });

  it('restores an archived brand and points to the typed names that wait', async () => {
    const archived = detail({ mergedIntoId: null, mergedIntoName: null });
    mount(archived, {
      [`POST catalog/admin/brands/${id(1)}/restore`]: ok({
        brand: { ...archived, status: 'active' },
        spellingsBack: 2,
        unlinked: { products: 20, names: 14 },
      }),
    });
    expect(screen.getByText('This brand is archived. Restore it to change it.')).toBeTruthy();
    expect(screen.queryByText('The address of a live brand does not change.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Restore…' }));
    const dialog = screen.getByRole('dialog', { name: 'Restore Al-Noor Foods?' });
    expect(within(dialog).getByText(/will be active again/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore brand' }));
    await expectToast('Al-Noor Foods restored. 14 typed names wait in Unlinked names.');
    expect(posts()[0]?.[2]).toEqual({ version: 5 });
    expect(vi.mocked(toast.success).mock.calls[0]?.[1]?.action?.label).toBe('Open');
    expect(refresh).toHaveBeenCalled();
  });

  it('names the brand that took a spelling when Restore is refused, and links to it', async () => {
    let alias = 'Cedar Kitchen';
    mount(
      detail({
        mergedIntoId: null,
        mergedIntoName: null,
        proposedBySellerId: id(40),
        approvedBy: null,
      }),
      {
        [`POST catalog/admin/brands/${id(1)}/restore`]: () =>
          refuse(409, 'brand.alias-taken', {
            alias,
            brands: [{ id: id(7), name: 'Cedar House' }],
          }),
      },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Restore…' }));
    const dialog = screen.getByRole('dialog');
    // A proposal that was never approved goes back to Proposed.
    expect(within(dialog).getByText(/goes back to Proposed/)).toBeTruthy();
    const yes = within(dialog).getByRole('button', { name: 'Restore brand' });
    fireEvent.click(yes);
    expect(await within(dialog).findByText(/is now a spelling of/)).toBeTruthy();
    expect(within(dialog).queryByText(/goes back to Proposed/)).toBeNull();
    expect(within(dialog).getByRole('link', { name: 'Cedar House' }).getAttribute('href')).toBe(
      `/catalog/brands/${id(7)}`,
    );
    // The other brand is not live, so nothing can be merged into it.
    expect(within(dialog).queryByRole('button', { name: /Merge into/ })).toBeNull();
    alias = 'cedar house';
    fireEvent.click(yes);
    expect(await within(dialog).findByText(/is now the name of/)).toBeTruthy();
  });

  it('offers to merge into the live brand that took the spelling, already picked', async () => {
    mount(detail({ mergedIntoId: null, mergedIntoName: null }), {
      [`POST catalog/admin/brands/${id(1)}/restore`]: refuse(409, 'brand.alias-taken', {
        alias: 'Al-Noor Foods',
        brands: [{ id: id(2), name: 'Al Noor Foods', status: 'active' }],
      }),
      'GET catalog/admin/brands?': ok({ items: [picked], total: 1 }),
      [IMPACT]: ok(
        impact({
          sources: [source(1, { status: 'archived', products: 0, productsLinked: 3 })],
          totals: { ...impact().totals, products: 0, sellers: 0, productsLinked: 3 },
        }),
      ),
      [BULK]: bulk({ done: 1 }, { mergeIds: [id(801)], productsMoved: 3 }),
      [undoRoute(801)]: undone(801, { source: { name: 'Al-Noor Foods', status: 'archived' } }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Restore…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Restore brand' }));
    expect(await screen.findByText(/or merge this brand into it/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Merge into Al Noor Foods…' }));
    const dialog = screen.getByRole('dialog', { name: 'Merge Al-Noor Foods into another brand?' });
    expect(within(dialog).getByText(/^Al-Noor Foods stays archived/)).toBeTruthy();
    expect(await within(dialog).findByText(/^3 published products with no brand/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Merge brand' }));
    await expectToast('Merged into Al Noor Foods · 3 products moved');
    expect(posts().at(-1)?.[2]).toMatchObject({ targetBrandId: id(2), items: [{ id: id(1) }] });
    pressToastAction('Undo');
    await expectToast('Merge undone. Al-Noor Foods is archived again.');
  });

  it('says before an Undo that a brand archived before the merge stays archived', async () => {
    mount(detail(), { [MERGES]: ok({ items: [merge({ sourcePriorStatus: 'archived' })] }) });
    fireEvent.click(
      (await screen.findAllByRole('button', { name: 'Undo merge of Al-Noor Foods…' }))[0]!,
    );
    expect(within(screen.getByRole('dialog')).getByText(/goes back to Archived/)).toBeTruthy();
  });

  it('shows the spellings an archived brand keeps, and where those of a merged one went', () => {
    mount(
      detail({ mergedIntoId: null, mergedIntoName: null, archivedAliases: ['AL NOOR', 'Alnoor'] }),
      {},
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Spellings 2' }));
    const list = screen.getByRole('list', { name: 'Other spellings' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((each) => each.textContent),
    ).toEqual(['AL NOOR', 'Alnoor']);
    expect(within(list).queryByRole('button')).toBeNull();
    expect(screen.getByText(/Restore brings these spellings back/)).toBeTruthy();
    cleanup();
    mount(detail(), {});
    fireEvent.click(screen.getByRole('tab', { name: 'Spellings' }));
    expect(screen.getByText(/The spellings of this brand are with/)).toBeTruthy();
    expect(screen.queryByText('No other spellings yet.')).toBeNull();
  });

  it('pairs each merge with the history entry written with it', () => {
    const at = (seconds: number) => new Date(Date.UTC(2026, 11, 21, 1, 0, seconds)).toISOString();
    const entry = (n: number, action: 'merged' | 'merged-into' | 'edited', seconds: number) => ({
      id: id(n),
      action,
      at: at(seconds),
    });
    const run = (n: number, role: 'source' | 'target', seconds: number) =>
      merge({
        mergeId: id(n),
        role,
        here: { mergedAt: at(seconds), undoUntil: at(59), undoneAt: null, returnable: null },
      });
    const found = mergesByEntry(
      [
        entry(1, 'merged', 2),
        entry(2, 'merged', 5),
        entry(3, 'edited', 5),
        entry(4, 'merged-into', 9),
      ],
      [run(11, 'target', 2), run(12, 'target', 5), run(13, 'target', 5), run(14, 'source', 9)],
    );
    expect([...found].map(([key, merges]) => [key, merges.map((each) => each.mergeId)])).toEqual([
      [id(1), [id(11)]],
      [id(2), [id(12), id(13)]],
      [id(4), [id(14)]],
    ]);
    const early = merge({ here: null, mergedAt: '2026-11-01T00:00:00.000Z' });
    expect(mergesByEntry([entry(4, 'merged-into', 9)], [early]).size).toBe(0);
  });
});
