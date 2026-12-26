// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../api/client.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { choiceOf, codeOf, radioOf, savedRadio, willDiffer } from './category-tax-model.ts';
import { CategoryTaxRuleSection } from './category-tax-rule.tsx';
import type { DetailBody, TaxRuleBody } from './types.ts';

// "Tax for products in this category" (tax section PR 1.3, design v7 sample 4): the parent's value
// or an own choice, how many products differ, a reason, and a two-step code for the stored draft.

const call = vi.mocked(callApi);
const CATEGORY = '0190a000-0000-7000-8000-000000000002';
const PARENT = '0190a000-0000-7000-8000-000000000001';
const DRAFT = '0190a000-0000-7000-8000-0000000000d1';
const PATH = `catalog/admin/categories/${CATEGORY}/tax-rule`;
const REASON = 'Plain bread is on the food guide';
const names = (id: string) => (id === PARENT ? 'Bakery' : id === CATEGORY ? 'Bread' : undefined);

const view = (over: Partial<TaxRuleBody> = {}): TaxRuleBody => ({
  categoryId: CATEGORY,
  treeVersion: 7,
  offered: [
    { code: 'taxable', labelKey: 'catalog.tax.taxable' },
    { code: 'gst-free', labelKey: 'catalog.tax.gst-free' },
  ],
  own: { choice: 'parent', taxCategoryCode: null, version: 0 },
  parent: { taxCategoryCode: null, sourceCategoryId: null },
  effective: { taxCategoryCode: null, sourceCategoryId: null },
  followers: 2,
  products: [
    { taxCategoryCode: 'taxable', products: 14 },
    { taxCategoryCode: 'gst-free', products: 3 },
  ],
  ...over,
});
const answer = (body: unknown): ApiResult<unknown> => ({ ok: true, status: 200, body });
const refuse = (status: number, code: string, details = {}): ApiResult<unknown> => ({
  ok: false,
  failure: { status, code, details },
});

function show(over: { canManage?: boolean; status?: string; onDirty?: () => void } = {}) {
  const onSaved = vi.fn();
  const ui = (treeVersion: number) => (
    <NextIntlClientProvider locale="en" messages={messages}>
      <StepUpProvider>
        <CategoryTaxRuleSection
          category={
            {
              id: CATEGORY,
              parentId: PARENT,
              status: over.status ?? 'active',
            } as DetailBody['category']
          }
          treeVersion={treeVersion}
          canManage={over.canManage ?? true}
          csrfToken="csrf"
          onDirty={over.onDirty ?? vi.fn()}
          onSaved={onSaved}
          categoryName={names}
        />
      </StepUpProvider>
    </NextIntlClientProvider>
  );
  const { rerender } = render(ui(7));
  return { onSaved, treeVersion: (version: number) => rerender(ui(version)) };
}
const radio = (name: string) => screen.findByRole<HTMLInputElement>('radio', { name });
const posts = () => call.mock.calls.filter(([method]) => method === 'POST');

beforeEach(() => {
  call.mockResolvedValue(answer(view()));
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  cleanup();
  call.mockReset();
});

describe('category tax model', () => {
  it('reads and writes each choice, and counts what differs', () => {
    const own = view({ own: { choice: 'tax-category', taxCategoryCode: 'gst-free', version: 1 } });
    expect(savedRadio(view())).toBe('parent');
    expect(savedRadio(view({ parent: null }))).toBe('');
    expect(savedRadio(own)).toBe(radioOf('gst-free'));
    expect(choiceOf(radioOf('gst-free'))).toEqual({
      choice: 'tax-category',
      taxCategoryCode: 'gst-free',
    });
    expect(choiceOf('parent')).toEqual({ choice: 'parent' });
    expect(willDiffer(own, radioOf('gst-free'))).toBe(14);
    expect(willDiffer(own, radioOf('taxable'))).toBe(3);
    expect(willDiffer(own, 'seller-chooses')).toBe(0);
    const inherited = view({ parent: { taxCategoryCode: 'taxable', sourceCategoryId: PARENT } });
    expect(codeOf(inherited, 'parent')).toBe('taxable');
    expect(willDiffer(inherited, 'parent')).toBe(3);
  });
});

describe('CategoryTaxRuleSection', () => {
  it('shows the parent as not set and how many products differ from a new choice', async () => {
    const onDirty = vi.fn();
    show({ onDirty });
    expect((await radio('Use parent category')).checked).toBe(true);
    expect(screen.getByText('Bakery: not set. The seller must choose.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save…' })).toBeNull();
    fireEvent.click(await radio('GST-free'));
    expect(screen.getByText(/14 published products will differ/)).toBeTruthy();
    expect(onDirty).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    const parent = await radio('Use parent category');
    expect(parent.checked).toBe(true);
    expect(document.activeElement).toBe(parent);
    expect(onDirty).toHaveBeenLastCalledWith(false);
  });

  it('names the category a value comes from', async () => {
    call.mockResolvedValue(
      answer(
        view({
          parent: { taxCategoryCode: 'gst-free', sourceCategoryId: PARENT },
          effective: { taxCategoryCode: 'gst-free', sourceCategoryId: PARENT },
        }),
      ),
    );
    show();
    expect(await screen.findByText('Bakery: GST-free.')).toBeTruthy();
  });

  it('a department has no parent choice and says when it is not set', async () => {
    call.mockResolvedValue(answer(view({ parent: null })));
    show();
    await radio('GST-free');
    expect(screen.queryByRole('radio', { name: 'Use parent category' })).toBeNull();
    expect(screen.getByText(/^Not set\./)).toBeTruthy();
  });

  it('stores a draft with a reason, asks a code for that draft and saves', async () => {
    const saved = view({
      treeVersion: 8,
      own: { choice: 'tax-category', taxCategoryCode: 'gst-free', version: 1 },
      effective: { taxCategoryCode: 'gst-free', sourceCategoryId: CATEGORY },
    });
    let proved = false;
    call.mockImplementation((method, path) => {
      if (method === 'GET') return Promise.resolve(answer(view()));
      if (path.endsWith('/drafts'))
        return Promise.resolve(answer({ draftId: DRAFT, subject: `${DRAFT}:7` }));
      if (path === 'identity/admin/step-up/verify') {
        proved = true;
        return Promise.resolve(answer({}));
      }
      return Promise.resolve(
        proved
          ? answer(saved)
          : refuse(403, 'second-factor.required', { actionKey: 'catalog.category-tax.change' }),
      );
    });
    const { onSaved } = show();
    fireEvent.click(await radio('GST-free'));
    fireEvent.click(screen.getByRole('button', { name: 'Save…' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Change the tax for new products in Bread',
    });
    expect(within(dialog).getByTestId('tax-effect').textContent).toMatch(
      /New products start as GST-free\. Until now, the seller had to choose\..*2 subcategories that follow/,
    );
    const confirm = within(dialog).getByRole('button', { name: 'Save with a two-step code' });
    fireEvent.click(confirm);
    expect(within(dialog).getByText('Add a reason of 10 to 500 characters.')).toBeTruthy();
    expect(posts()).toEqual([]);
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: REASON } });
    fireEvent.click(confirm);

    const code = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    fireEvent.change(within(code).getAllByRole('textbox')[0]!, { target: { value: '123456' } });
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(posts().map(([, path, body]) => [path, body])).toEqual([
      [
        `${PATH}/drafts`,
        { treeVersion: 7, choice: 'tax-category', taxCategoryCode: 'gst-free', reason: REASON },
      ],
      [PATH, { draftId: DRAFT }],
      [
        'identity/admin/step-up/verify',
        { actionKey: 'catalog.category-tax.change', code: '123456', subject: `${DRAFT}:7` },
      ],
      [PATH, { draftId: DRAFT }],
    ]);
    expect(screen.getByText('Tax choice saved.')).toBeTruthy();
    const now = await radio('GST-free');
    expect(now.checked).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(now));
    expect(screen.getByText(/14 published products differ from this choice/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save…' })).toBeNull();
  });

  it('explains a stale tree and reads the row again, keeping the choice and the reason', async () => {
    call.mockImplementation((method) =>
      Promise.resolve(method === 'GET' ? answer(view()) : refuse(409, 'conflict.stale')),
    );
    show();
    fireEvent.click(await radio('Seller must choose'));
    fireEvent.click(screen.getByRole('button', { name: 'Save…' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: REASON } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save with a two-step code' }));
    expect(await within(dialog).findByText(/tree changed since/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Read again' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await radio('Seller must choose')).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save…' }));
    expect(screen.getByLabelText<HTMLTextAreaElement>(/^Reason/).value).toBe(REASON);
    expect(call.mock.calls.filter(([method]) => method === 'GET')).toHaveLength(2);
  });

  const code = (taxCategoryCode: string | null) => ({ taxCategoryCode, sourceCategoryId: PARENT });
  it.each([
    [code('gst-free'), 'Seller must choose', /^The seller must choose the tax .* as GST-free\./],
    [code('gst-free'), 'Taxable', /^New products start as Taxable instead of GST-free\./],
    [code('gst-free'), 'GST-free', /^New products still start as GST-free\./],
    [code(null), 'Seller must choose', /^The seller must still choose the tax/],
  ])('says what a save does from %j to %s', async (parent, to, words) => {
    call.mockResolvedValue(answer(view({ parent, effective: parent })));
    show();
    fireEvent.click(await radio(to));
    fireEvent.click(screen.getByRole('button', { name: 'Save…' }));
    expect((await screen.findByTestId('tax-effect')).textContent).toMatch(words);
  });

  it('says what is in force, and from where, to who cannot change it', async () => {
    const parent = code('gst-free');
    call.mockResolvedValue(answer(view({ parent, effective: parent })));
    show({ canManage: false });
    expect(await screen.findByText('Now: GST-free, from Bakery.')).toBeTruthy();
  });

  it('reads again when the page holds a newer tree version', async () => {
    const page = show();
    await radio('GST-free');
    page.treeVersion(7);
    expect(call).toHaveBeenCalledTimes(1);
    page.treeVersion(8);
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
  });

  it.each([
    [{ canManage: false }, 'You can view this choice but not change it.'],
    [{ status: 'archived' }, null],
  ])('is read only for %j', async (over, text) => {
    show(over);
    expect((await radio('GST-free')).matches(':disabled')).toBe(true);
    if (text !== null) expect(screen.getByText(text)).toBeTruthy();
  });

  it('shows the versions with their reason and author, and reads older ones', async () => {
    const own = { choice: 'seller-chooses', taxCategoryCode: null, version: 2 } as const;
    const item = (version: number, over = {}) => ({
      version,
      choice: 'tax-category',
      taxCategoryCode: 'taxable',
      reason: `Reason of version ${version}`,
      at: '2026-12-25T01:00:00Z',
      by: { kind: 'platform', displayName: 'Sara' },
      ...over,
    });
    call.mockImplementation((_method, path) =>
      Promise.resolve(
        path.endsWith('/history')
          ? answer({
              items: [item(2, { choice: 'seller-chooses', taxCategoryCode: null })],
              next: 2,
            })
          : path.includes('/history?after=2')
            ? answer({ items: [item(1)], next: null })
            : answer(view({ own })),
      ),
    );
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Show history (2)' }));
    const list = await screen.findByRole('list', { name: 'History of the tax choice' });
    expect(list.textContent).toMatch(/Version 2: Seller must choose.*Sara.*Reason of version 2/);
    fireEvent.click(screen.getByRole('button', { name: 'Show older' }));
    await waitFor(() => expect(list.textContent).toContain('Version 1: Taxable'));
    expect(screen.queryByRole('button', { name: 'Show older' })).toBeNull();
  });

  it('offers to try again when the row cannot be read', async () => {
    call.mockResolvedValueOnce(refuse(503, 'access.unavailable'));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await radio('GST-free')).toBeTruthy();
  });
});
