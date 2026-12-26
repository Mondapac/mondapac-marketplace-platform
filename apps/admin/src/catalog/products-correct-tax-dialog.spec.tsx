// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { toast, Toaster } from '@mondapac/ui';
import { callApi } from '../api/client.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { ProductsCorrectTaxDialog } from './products-correct-tax-dialog.tsx';

const API = 'catalog/admin/product-tax-corrections';
const [ONE, TWO] = ['p-1', 'p-2'];
const DRAFT = { id: 'batch-1', subject: 'batch-1:1:abc', expiresAt: '2026-12-26T00:35:00Z' };
const REASON = 'Checked with the guide.';
const prepared = {
  draft: DRAFT,
  products: 2,
  groups: [{ fromTaxCode: 'taxable', toTaxCode: 'gst_free', products: 2 }],
  skipped: [
    { code: 'tax.unchanged', products: 1 },
    { code: 'product.seller-only', products: 1 },
  ],
  sellers: 2,
  differ: 1,
  pending: 1,
};
const running = {
  ...{ id: DRAFT.id, state: 'running', waiting: 2, corrected: 0, failed: 0 },
  skipped: [] as { code: string; products: number }[],
};
const NEEDS_CODE = {
  status: 403,
  code: 'second-factor.required',
  details: { actionKey: 'catalog.tax-category.override' },
};

const call = vi.mocked(callApi);
const onClose = vi.fn();
const onChanged = vi.fn();
type Reply = { readonly failure: object } | object;
/** The answers by `METHOD path`, used up in order; the last one stays. */
let replies: Record<string, Reply[]>;
const sent = (method: string, path: string) =>
  call.mock.calls.filter(([m, p]) => m === method && p === path).map(([, , body]) => body);

function mount(name?: string) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <StepUpProvider>
        <ProductsCorrectTaxDialog
          productIds={[ONE, TWO]}
          {...(name === undefined ? {} : { name })}
          csrfToken="csrf-1"
          onClose={onClose}
          onChanged={onChanged}
        />
      </StepUpProvider>
      <Toaster labels={{ region: messages.toast.region, close: messages.toast.close }} />
    </NextIntlClientProvider>,
  );
}

const button = (name: string) => screen.getByRole('button', { name });
async function fill(reason = REASON) {
  fireEvent.change(await screen.findByLabelText(/^Reason/), { target: { value: reason } });
}
async function toSummary() {
  await fill();
  fireEvent.click(button('Continue'));
  await screen.findByRole('heading', { name: 'Correct 2 products?' });
}
const tick = () => act(() => vi.advanceTimersByTimeAsync(1500));

describe('Correct tax', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.clearAllMocks();
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute('open');
    };
    replies = {
      [`GET ${API}/options`]: [
        {
          taxCategories: [
            { code: 'taxable', labelKey: 'catalog.tax.taxable' },
            { code: 'gst_free', labelKey: 'catalog.tax.gst-free' },
          ],
        },
      ],
      [`POST ${API}`]: [prepared],
      [`POST ${API}/batch-1/confirm`]: [{ failure: NEEDS_CODE }, running],
      'POST identity/admin/step-up/verify': [{}],
      [`GET ${API}/batch-1`]: [running],
    };
    call.mockImplementation(((method: string, path: string) => {
      const queue = replies[`${method} ${path}`] ?? [];
      const reply = queue.length > 1 ? queue.shift()! : queue[0]!;
      return Promise.resolve(
        'failure' in reply ? { ok: false, ...reply } : { ok: true, status: 200, body: reply },
      );
    }) as never);
  });
  afterEach(() => {
    cleanup();
    toast.dismiss();
    vi.useRealTimers();
  });

  it('prepares, shows what it will do, asks for the code of that batch and waits for the end', async () => {
    replies[`GET ${API}/batch-1`] = [
      { ...running, waiting: 1, corrected: 1 },
      {
        ...{ ...running, waiting: 0, corrected: 1, failed: 0 },
        skipped: [{ code: 'product.changed', products: 1 }],
      },
    ];
    mount();
    await fill(' Checked with  the guide. ');
    expect(screen.getByLabelText<HTMLInputElement>('Same as the product’s category').checked).toBe(
      true,
    );
    fireEvent.click(button('Continue'));
    const dialog = await screen.findByRole('dialog', { name: 'Correct 2 products?' });
    expect(sent('POST', API)).toEqual([
      { productIds: [ONE, TWO], target: 'category', reason: REASON },
    ]);
    // Each step takes the focus.
    await vi.waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole('group')));
    const text = dialog.textContent;
    expect(text).toContain('2 products: from Taxable to GST-free.');
    expect(text).toContain(
      '2 products are left out: 1 already in this tax category, 1 owned by Mondapac.',
    );
    expect(text).toContain('2 sellers get one email each.');
    expect(text).toContain('1 product will differ from its category.');
    expect(text).toContain('1 product has a change waiting for review.');

    fireEvent.click(button('Correct tax'));
    const code = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    expect(code.textContent).toContain('correct the tax category of these products');
    fireEvent.paste(within(code).getByLabelText('Digit 1 of 6'), {
      clipboardData: { getData: () => '123456' },
    });
    await screen.findByText(/0 of 2 products handled/);
    const working = screen.getByRole('dialog', { name: 'Correcting 2 products' });
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(within(working).getAllByRole('button').at(-1)),
    );
    expect(within(working).getByRole('status').textContent).not.toContain('close this window');
    expect(sent('POST', 'identity/admin/step-up/verify')).toEqual([
      { actionKey: 'catalog.tax-category.override', code: '123456', subject: DRAFT.subject },
    ]);
    await tick();
    expect(await screen.findByText(/1 of 2 products handled/)).toBeTruthy();
    expect(onChanged).not.toHaveBeenCalled();
    await tick();
    expect(
      await screen.findByText('1 product corrected. 1 skipped: 1 changed since you confirmed.'),
    ).toBeTruthy();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('gives one chosen tax category to all, for one product by its name', async () => {
    mount('Loose tea');
    expect(
      await screen.findByRole('dialog', { name: 'Correct the tax category of Loose tea' }),
    ).toBeTruthy();
    await fill();
    fireEvent.click(screen.getByLabelText('GST-free'));
    fireEvent.click(button('Continue'));
    await screen.findByRole('dialog', { name: 'Correct the tax category of Loose tea?' });
    expect(sent('POST', API)).toEqual([
      {
        productIds: [ONE, TWO],
        target: 'tax-category',
        taxCategoryCode: 'gst_free',
        reason: REASON,
      },
    ]);
    // Back keeps the choice and the reason.
    fireEvent.click(button('Back'));
    expect(screen.getByLabelText<HTMLInputElement>('GST-free').checked).toBe(true);
    await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('GST-free')));
    expect(screen.getByLabelText<HTMLTextAreaElement>(/^Reason/).value).toBe(REASON);
  });

  it('sends nothing without a reason, and says so when nothing can be corrected', async () => {
    replies[`POST ${API}`] = [
      {
        ...{ ...prepared, draft: null, products: 0, groups: [], sellers: 0, differ: 0, pending: 0 },
        skipped: [{ code: 'tax.no-category-value', products: 2 }],
      },
    ];
    mount();
    await fill('short');
    fireEvent.click(button('Continue'));
    expect(sent('POST', API)).toEqual([]);
    expect(document.activeElement).toBe(screen.getByLabelText(/^Reason/));
    await fill();
    fireEvent.click(button('Continue'));
    expect(await screen.findByText('None of these products can be corrected.')).toBeTruthy();
    expect(screen.getByText(/2 in a product category that has no tax category set/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Correct tax' })).toBeNull();
  });

  it('goes back to the form when the batch is too old, and stays when the code is cancelled', async () => {
    mount();
    await toSummary();
    fireEvent.click(button('Correct tax'));
    const code = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    fireEvent.click(within(code).getByRole('button', { name: 'Cancel' }));
    await vi.waitFor(() =>
      expect(button('Correct tax').getAttribute('aria-busy')).not.toBe('true'),
    );
    expect(screen.queryByRole('alert')).toBeNull();

    replies[`POST ${API}/batch-1/confirm`] = [
      { failure: { status: 404, code: 'tax-correction.not-found' } },
    ];
    fireEvent.click(button('Correct tax'));
    expect(await screen.findByText(/The summary is out of date/)).toBeTruthy();
    expect(screen.getByLabelText<HTMLTextAreaElement>(/^Reason/).value).toBe(REASON);
  });

  it.each([
    [409, 'tax.second-admin-no-step', /need a second admin/],
    [403, 'access.denied', /don’t have access to correct tax/],
    [404, 'product.not-found', /can’t be found/],
    [409, 'conflict.retry', /Another admin was changing/],
    [503, 'access.unavailable', /That didn’t work/],
  ])('explains %s %s', async (status, code, words) => {
    replies[`POST ${API}`] = [{ failure: { status, code } }];
    mount();
    await fill();
    fireEvent.click(button('Continue'));
    expect(await screen.findByText(words)).toBeTruthy();
  });

  it('can be closed while the batch runs, and stops asking after failed reads', async () => {
    replies[`POST ${API}/batch-1/confirm`] = [running];
    const view = mount();
    await toSummary();
    fireEvent.click(button('Correct tax'));
    await screen.findByText(/0 of 2 products handled/);
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]!);
    expect(await screen.findByText(/goes on in the background/)).toBeTruthy();
    expect(onChanged).toHaveBeenCalledTimes(1);
    view.unmount();

    replies[`GET ${API}/batch-1`] = [{ failure: { status: 503, code: 'access.unavailable' } }];
    mount();
    await toSummary();
    fireEvent.click(button('Correct tax'));
    await screen.findByText(/0 of 2 products handled/);
    for (let read = 0; read < 5; read += 1) await tick();
    expect(onChanged).toHaveBeenCalledTimes(2);
    const asked = sent('GET', `${API}/batch-1`).length;
    await tick();
    expect(sent('GET', `${API}/batch-1`)).toHaveLength(asked);
  });

  it('offers a retry when the tax categories cannot be loaded', async () => {
    const path = `GET ${API}/options`;
    replies[path] = [{ failure: { status: 503, code: 'access.unavailable' } }, ...replies[path]!];
    mount();
    expect(await screen.findByText('Tax categories could not be loaded.')).toBeTruthy();
    fireEvent.click(button('Try again'));
    expect(await screen.findByLabelText('Taxable')).toBeTruthy();
    const checked = screen.getByLabelText('Same as the product’s category');
    await vi.waitFor(() => expect(document.activeElement).toBe(checked));
  });
});
