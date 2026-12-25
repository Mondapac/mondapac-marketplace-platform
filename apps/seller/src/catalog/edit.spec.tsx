// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Ui from '@mondapac/ui';
import messages from '../../messages/en.json';

vi.mock('@mondapac/ui', async (original) => ({
  ...(await original<typeof Ui>()),
  // These tests count the form's own calls; the writer's status read is tested in writer-in-form.
  DescriptionWriter: () => null,
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
const refresh = vi.fn();
const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, replace }) }));

import { callApi } from '../api/client.ts';
import { editProblemOf } from './edit-errors.ts';
import { contentWith, EditForm } from './edit-form.tsx';
import type { ProductView } from './types.ts';
import { expectToast } from '../../test/toast-spy.ts';

const call = vi.mocked(callApi);
const reload = vi.fn();
const product = (over: Partial<ProductView> = {}): ProductView => ({
  productId: 'p1',
  productCode: 'P00000001',
  typeCode: 'grocery',
  familyCode: 'food',
  variantModel: 'single',
  status: 'draft',
  pausedAt: null,
  variants: [
    { variantId: 'v1', state: 'active', variantCode: 'P-000001-0v1' },
    { variantId: 'v2', state: 'retired', variantCode: 'P-000001-0v2' },
  ],
  maxVariants: 5,
  sensitiveFields: [],
  lastChangedAt: '2026-10-01T00:00:00Z',
  createdAt: '2026-10-01T00:00:00Z',
  pendingSubmittedAt: null,
  form: { taxCategories: [], units: [], fields: [], categories: [] },
  workingCopy: {
    content: {
      texts: { 'en-AU': { name: 'Olive oil' }, ar: { name: 'زيت' } },
      attributes: { size: '1L' },
      storageTemperature: 'ambient',
    },
    lastSavedAt: '2026-10-01T00:00:00Z',
    baseRevisionId: null,
  },
  published: null,
  pending: null,
  ...over,
});
const mount = (p: ProductView = product(), beforeApproval = false) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <EditForm
        product={p}
        photos={[]}
        locales={['en-AU', 'ar']}
        defaultLocale="en-AU"
        marketName="Australia"
        csrfToken="csrf"
        beforeApproval={beforeApproval}
      />
    </NextIntlClientProvider>,
  );
const saved = { ok: true, status: 200, body: { variantIds: ['v1'], refusedFields: [] } } as const;

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window, 'location', {
    value: {
      assign: vi.fn(),
      reload,
      href: `${document.baseURI.replace(/\/$/, '')}/products/p1/edit`,
    },
    writable: true,
  });
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('EditForm', () => {
  it('goes back to the products list, not to itself, and shows the working copy and suggest link', () => {
    mount(product({ status: 'published' }));
    expect(screen.getByRole('link', { name: 'Back to products' }).getAttribute('href')).toBe(
      '/products',
    );
    expect(screen.getByText(/^Saved /).getAttribute('role')).toBe('status');
    expect(screen.getByText(/^Type: /)).toBeTruthy();
    expect(screen.getByText(/^Created: /)).toBeTruthy();
    expect(screen.getByText(/^Last change: /)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Suggest a value' }).getAttribute('href')).toBe(
      '/value-suggestions/new?product=p1',
    );
  });

  it('offers no suggest link for a retired product', () => {
    mount(product({ status: 'retired' }));
    expect(screen.queryByRole('link', { name: 'Suggest a value' })).toBeNull();
  });

  it('hides what needs an approved seller while the seller waits for approval', () => {
    mount(product(), true);
    expect(screen.queryByRole('button', { name: 'Submit for review' })).toBeNull();
    expect(screen.getByText(/after we approve your store/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: /[Ss]uggest/ })).toBeNull();
    expect(screen.getByLabelText('Title')).toBeTruthy();
  });

  describe('Delete product', () => {
    const open = () => fireEvent.click(screen.getByRole('button', { name: 'Delete product' }));
    const confirm = () => {
      const dialog = screen.getByRole('dialog', { name: 'Delete Olive oil?' });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete product' }));
    };

    it('asks first, deletes the draft and goes back to the list', async () => {
      call.mockResolvedValue({ ok: true, status: 200, body: { deleted: true } });
      mount();
      open();
      expect(call).not.toHaveBeenCalled();
      confirm();
      await waitFor(() => expect(replace).toHaveBeenCalledWith('/products'));
      expect(call).toHaveBeenCalledWith('DELETE', 'catalog/seller/products/p1', undefined, 'csrf');
    });

    it('says why a product sent before stays, and leaves the page as it is', async () => {
      call.mockResolvedValue({
        ok: false,
        failure: { status: 409, code: 'product.not-a-draft' },
      });
      mount();
      open();
      confirm();
      expect(await screen.findByText(/sent this product for review before/)).toBeTruthy();
      expect(replace).not.toHaveBeenCalled();
    });

    it('is not offered for a published product', () => {
      mount(product({ status: 'published' }));
      expect(screen.queryByRole('button', { name: 'Delete product' })).toBeNull();
    });
  });

  it('keeps the card order: Status, Product, then Organisation', () => {
    mount();
    const status = screen.getByRole('button', { name: 'Submit for review' });
    const title = screen.getByLabelText('Title');
    const organisation = screen.getByRole('heading', { name: 'Organisation' });
    const follows = (a: HTMLElement, b: HTMLElement) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(status, title)).toBe(true);
    expect(follows(title, organisation)).toBe(true);
    expect(screen.queryByText('Your offer')).toBeNull();
  });

  it('saves only the texts and sends every other draft key back unchanged', async () => {
    call.mockResolvedValue(saved);
    mount();
    fireEvent.change(screen.getAllByLabelText(/Short description/)[0] as HTMLElement, {
      target: { value: ' Cold pressed ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'PUT',
      'catalog/seller/products/p1/draft',
      {
        content: {
          texts: {
            'en-AU': { name: 'Olive oil', shortDescription: 'Cold pressed' },
            ar: { name: 'زيت' },
          },
          attributes: { size: '1L' },
          storageTemperature: 'ambient',
        },
        variantIds: ['v1'],
      },
      'csrf',
    );
    await expectToast('Draft saved.');
  });

  it('saves the net quantity of a product without variants on its one variant', async () => {
    call.mockResolvedValue(saved);
    mount();
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '500' } });
    fireEvent.change(screen.getByLabelText('Unit'), { target: { value: 'g' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    const body = call.mock.calls[0]?.[2] as { content: Record<string, unknown> };
    expect(body.content['variants']).toEqual([
      { variantId: 'v1', netQuantity: { amount: 500, unit: 'g' } },
    ]);
  });

  it('keeps the save back while the net quantity has no unit', async () => {
    mount();
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '500' } });
    expect(
      screen.getByText('Enter both the amount and the unit, or leave both empty.'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Fix the net quantity before saving.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('submits without saving first when nothing changed', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { revisionId: 'r1', revisionNo: 1, published: false },
    });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Submit for review' }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith(
      'POST',
      'catalog/seller/products/p1/submit',
      { replacePending: false },
      'csrf',
    );
  });

  it('saves first when changed, then submits, once even on a double click', async () => {
    call.mockResolvedValueOnce(saved).mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { revisionId: 'r1', revisionNo: 1, published: true },
    });
    mount();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Olive oil 1L' } });
    const button = screen.getByRole('button', { name: 'Submit for review' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(call.mock.calls.map((c) => c[0])).toEqual(['PUT', 'POST']);
    await expectToast('Published.');
  });

  it('shows the title and description once, in the default language, with no language cards', () => {
    mount();
    expect(screen.getAllByLabelText('Title')).toHaveLength(1);
    expect(screen.getAllByLabelText(/^Description/)).toHaveLength(1);
    expect(screen.queryByText(/Texts \(/)).toBeNull();
    expect(
      screen.getByText('In English. It is translated when a new buyer language is published.'),
    ).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Title').value).toBe('Olive oil');
  });

  it('sends the other languages of the draft back untouched, edited or not', async () => {
    call.mockResolvedValue(saved);
    mount();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Olive oil 2' } });
    fireEvent.change(screen.getByLabelText(/^Description/), { target: { value: 'Cold pressed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    const body = call.mock.calls[0]?.[2] as { content: { texts: Record<string, unknown> } };
    expect(body.content.texts).toEqual({
      'en-AU': { name: 'Olive oil 2', description: 'Cold pressed' },
      ar: { name: 'زيت' },
    });
  });

  it('lays the cards out in order, Status first, and has no price, stock or cost field', () => {
    mount();
    const headings = Array.from(document.querySelectorAll('h2')).map((h) => h.textContent);
    expect(headings.slice(0, 3)).toEqual(['Status', 'Product', 'Category and tags']);
    expect(headings.at(-1)).toBe('Organisation');
    expect(headings.indexOf('Photos')).toBeGreaterThan(headings.indexOf('Product'));
    expect(headings.indexOf('Photos')).toBeLessThan(headings.indexOf('Organisation'));
    expect(screen.queryByLabelText(/^(price|stock|cost)/i)).toBeNull();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Olive oil');
    expect(screen.queryByText('Your product · Australia · P00000001')).toBeNull();
    expect(screen.getByText('Your product')).toBeTruthy();
  });

  it('shows the unsaved bar only after an edit, and asks before leaving with unsaved edits', async () => {
    mount();
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Olive' } });
    expect(screen.getByRole('region', { name: 'Unsaved changes' }).textContent).toContain(
      'Unsaved changes',
    );
    fireEvent.click(screen.getByRole('link', { name: 'Back to products' }));
    expect(await screen.findByText('Leave this page?')).toBeTruthy();
    expect(screen.getByText("Your changes to Olive oil aren't saved.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Leave without saving' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
  });

  it('throws the edits away with Discard in the bar by reading the page again', () => {
    mount();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Olive' } });
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('keeps Submit off, and names what is missing, until the product can be submitted', () => {
    mount(
      product({
        form: {
          taxCategories: [{ code: 'gst', labelKey: 'catalog.tax.gst' }],
          units: [],
          fields: [],
          categories: [{ categoryId: 'c1', parentId: null, names: { 'en-AU': 'Pantry' } }],
        },
      }),
    );
    const submitButton = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Submit for review',
    });
    expect(submitButton.disabled).toBe(false);
    expect(submitButton.getAttribute('aria-disabled')).toBe('true');
    const callsBefore = call.mock.calls.length;
    fireEvent.click(submitButton);
    expect(call.mock.calls.length).toBe(callsBefore);
    expect(
      screen.getByText('To submit: choose a category and choose the tax category.'),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: '' } });
    expect(
      screen.getByText('To submit: add a title, choose a category and choose the tax category.'),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Storage temperature'), { target: { value: '' } });
    expect(
      screen.getByText(
        'To submit: add a title, choose a category, choose the tax category and choose the storage temperature.',
      ),
    ).toBeTruthy();
  });

  it('tells the seller when an admin paused the product, and not otherwise', () => {
    mount(product({ status: 'published', pausedAt: '2026-11-01T01:00:00.000Z' }));
    expect(screen.getByText('Mondapac paused this product.')).toBeTruthy();
    expect(screen.getByText("Buyers can't find it and your offers are off sale.")).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
    cleanup();
    mount(product({ status: 'published' }));
    expect(screen.queryByText('Mondapac paused this product.')).toBeNull();
  });

  it('shows the claim words error under the title and counts it in the bar', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: {
        variantIds: ['v1'],
        refusedFields: [
          { field: 'texts.name', ref: null, locale: 'en-AU', code: 'claim-text.found' },
        ],
      },
    });
    mount();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Halal oil' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit for review' }));
    expect(
      await screen.findByText(
        'Product text can\'t include certification words like "halal". Badges come from seller offers.',
      ),
    ).toBeTruthy();
    expect(screen.getByText(/1 field needs fixing/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save draft' }).disabled).toBe(
      true,
    );
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('shows not-ready issues as plain text', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: {
        status: 422,
        code: 'revision.not-ready',
        details: { issues: [{ path: 'attributes.size', code: '<b>required</b>' }] },
      },
    });
    mount();
    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'x' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('attributes.size: <b>required</b>')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reload the product' })).toBeNull();
  });

  it('marks a refused storage temperature by its field and clears it once one is chosen', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: {
        status: 422,
        code: 'revision.not-ready',
        details: { issues: [{ path: 'storageTemperature', code: 'required' }] },
      },
    });
    mount();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Choose the storage temperature.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Storage temperature'), {
      target: { value: 'frozen' },
    });
    expect(screen.queryByText('Choose the storage temperature.')).toBeNull();
    expect(screen.queryByText('storageTemperature: required')).toBeNull();
  });

  it('explains a held-back submit when a suggested value is still waiting', () => {
    const problem = editProblemOf({
      status: 422,
      code: 'revision.not-ready',
      details: { issues: [{ path: 'attributes.flavour', code: 'attribute.suggestion-pending' }] },
    });
    expect(problem.key).toBe('catalog.edit.error.suggestion-pending');
    expect(problem.details).toEqual(['attributes.flavour: attribute.suggestion-pending']);
    expect(
      editProblemOf({
        status: 422,
        code: 'revision.not-ready',
        details: { issues: [{ path: 'attributes.size', code: 'attribute.required' }] },
      }).key,
    ).toBe('catalog.edit.error.not-ready');
  });

  it('offers the replace option only when a revision is waiting', () => {
    mount();
    expect(screen.queryByLabelText(/Replace the revision/)).toBeNull();
    cleanup();
    mount(product({ pending: {} as ProductView['pending'] }));
    expect(screen.getByLabelText(/Replace the revision/)).toBeTruthy();
  });
});

describe('contentWith and editProblemOf', () => {
  it('drops empty texts and keeps other keys', () => {
    expect(
      contentWith(
        { a: 1, texts: { x: { name: 'keep' }, y: { name: 'old', description: 'old text' } } },
        'y',
        { name: 'n', shortDescription: '', description: ' ' },
      ),
    ).toEqual({ a: 1, texts: { x: { name: 'keep' }, y: { name: 'n' } } });
    expect(
      contentWith(undefined, 'y', { name: ' ', shortDescription: '', description: '' }),
    ).toEqual({
      texts: {},
    });
  });

  it('maps codes to messages and asks for a reload when stale', () => {
    expect(editProblemOf({ status: 409, code: 'conflict.stale' })).toMatchObject({
      key: 'catalog.edit.error.stale',
      reload: true,
    });
    expect(
      editProblemOf({ status: 429, code: 'request.throttled', details: { retryAfterSeconds: 5 } }),
    ).toMatchObject({ values: { seconds: 5 } });
    expect(editProblemOf({ status: 500, code: 'x' }).key).toBe('catalog.edit.error.unknown');
  });
});
