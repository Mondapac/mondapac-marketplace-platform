// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../../api/client.ts';
import { RelatedProductsCard, type RelatedLinks } from './related-products-card.tsx';

// The Related products card of the product form (related products phase 5): it reads the picked
// list, adds from the catalogue search (never the product itself), reorders and removes, saves each
// change at once, names a kept product buyers no longer see, and says why a refused add failed.

const call = vi.mocked(callApi);
const PRODUCT = '0190a000-0000-7000-8000-000000000001';
const A = '0190a000-0000-7000-8000-00000000000a';
const B = '0190a000-0000-7000-8000-00000000000b';
const C = '0190a000-0000-7000-8000-00000000000c';
const PATH = `catalog/admin/platform-products/${PRODUCT}/related-products`;

const link = (productId: string, name: string, shown = true) => ({
  productId,
  productCode: `P-${name}`,
  name,
  status: shown ? 'published' : 'withdrawn',
  paused: false,
  shown,
});
const view = (links: RelatedLinks['links']): RelatedLinks => ({
  productId: PRODUCT,
  max: 12,
  links,
});
const answer = (body: unknown): ApiResult<unknown> => ({ ok: true, status: 200, body });

function show() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <RelatedProductsCard productId={PRODUCT} csrfToken="csrf" />
    </NextIntlClientProvider>,
  );
}
const puts = () => call.mock.calls.filter(([method]) => method === 'PUT');

describe('RelatedProductsCard', () => {
  beforeEach(() => call.mockReset());
  afterEach(cleanup);

  it('shows the saved list in order and names a kept product buyers do not see', async () => {
    call.mockResolvedValueOnce(answer(view([link(A, 'Bread'), link(B, 'Old jam', false)])));
    show();
    const [list] = await screen.findAllByRole('list');
    expect(
      within(list!)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([expect.stringContaining('Bread'), expect.stringContaining('Old jam')]);
    expect(call).toHaveBeenCalledWith('GET', PATH);
    expect(screen.getByText(/Not shown to buyers now .*Old jam/)).toBeTruthy();
    expect(screen.getByText('2 of 12', { exact: false })).toBeTruthy();
  });

  it('moves and removes with one save each, then shows what was saved', async () => {
    call.mockResolvedValueOnce(answer(view([link(A, 'Bread'), link(B, 'Butter')])));
    show();
    await screen.findByText('Bread');
    call.mockResolvedValueOnce(answer(view([link(B, 'Butter'), link(A, 'Bread')])));
    // Butter's first button is Up.
    const butter = screen.getByText('Butter').closest('li') as HTMLElement;
    fireEvent.click(within(butter).getAllByRole('button')[0]!);
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toEqual(['PUT', PATH, { linkedProductIds: [B, A] }, 'csrf']);
    await screen.findByText('Saved.');
    call.mockResolvedValueOnce(answer(view([link(B, 'Butter')])));
    const bread = screen.getByText('Bread').closest('li') as HTMLElement;
    const buttons = within(bread).getAllByRole('button');
    fireEvent.click(buttons[buttons.length - 1]!);
    await waitFor(() => expect(puts()).toHaveLength(2));
    expect(puts()[1]?.[2]).toEqual({ linkedProductIds: [B] });
    await waitFor(() => expect(screen.queryByText('Bread')).toBeNull());
  });

  it('adds from the search, never offers the product itself, and explains a refused add', async () => {
    call.mockResolvedValueOnce(answer(view([])));
    show();
    const search = await screen.findByLabelText(/Search/i);
    call.mockResolvedValueOnce(
      answer({
        items: [
          { productId: PRODUCT, name: 'This product', productCode: 'P1' },
          { productId: C, name: 'Draft cheese', productCode: 'P3' },
        ],
      }),
    );
    fireEvent.change(search, { target: { value: 'che' } });
    const add = await screen.findByRole('button', { name: /Add/ }, { timeout: 2000 });
    expect(screen.queryByText('This product')).toBeNull();
    call.mockResolvedValueOnce({
      ok: false,
      failure: {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'linkedProductIds.0', code: 'not-linkable' }] },
      },
    });
    fireEvent.click(add);
    await screen.findByText('Draft cheese is not published, so it cannot be added.');
    expect(puts()[0]?.[2]).toEqual({ linkedProductIds: [C] });
  });

  it('keeps the list on screen after a concurrent save, shows the other list and says why', async () => {
    call.mockResolvedValueOnce(answer(view([link(A, 'Bread'), link(B, 'Butter')])));
    show();
    await screen.findByText('Bread');
    call.mockResolvedValueOnce({ ok: false, failure: { status: 409, code: 'conflict.retry' } });
    call.mockResolvedValueOnce(answer(view([link(C, 'Cheese')])));
    const bread = screen.getByText('Bread').closest('li') as HTMLElement;
    const buttons = within(bread).getAllByRole('button');
    fireEvent.click(buttons[buttons.length - 1]!);
    await screen.findByText(/Someone else changed this list meanwhile/);
    await screen.findByText('Cheese');
    expect(screen.queryByText('Loading related products…')).toBeNull();
    expect(call.mock.calls.filter(([method]) => method === 'GET')).toHaveLength(2);
  });

  it('offers a retry when the list cannot be read', async () => {
    call.mockResolvedValueOnce({ ok: false, failure: { status: 503, code: 'access.unavailable' } });
    show();
    await screen.findByText('Related products could not be loaded.');
    call.mockResolvedValueOnce(answer(view([link(A, 'Bread')])));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('Bread');
  });
});
