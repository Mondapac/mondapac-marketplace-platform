// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
  // The card's own calls take the queued answers; the picker's reads of the catalogue answer here.
  const queue: ApiResult<unknown>[] = [];
  let catalogue: readonly object[] = [];
  // Holds a save open until a test lets it go.
  let saving: Promise<void> = Promise.resolve();
  const holdSave = () => {
    let release = () => {};
    saving = new Promise((resolve) => (release = resolve));
    return () => release();
  };
  const next = (result: ApiResult<unknown>) => queue.push(result);
  beforeEach(() => {
    queue.length = 0;
    catalogue = [];
    saving = Promise.resolve();
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    call.mockReset();
    call.mockImplementation(async (method, path) => {
      const result = await Promise.resolve(
        (path.startsWith('catalog/admin/products?')
          ? answer({ items: path.includes('ids=') ? [] : catalogue, total: catalogue.length })
          : queue.shift()) as never,
      );
      if (method === 'PUT') await saving;
      return result;
    });
  });
  afterEach(cleanup);

  it('shows the saved list in order and names a kept product buyers do not see', async () => {
    next(answer(view([link(A, 'Bread'), link(B, 'Old jam', false)])));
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
    next(answer(view([link(A, 'Bread'), link(B, 'Butter')])));
    show();
    await screen.findByText('Bread');
    next(answer(view([link(B, 'Butter'), link(A, 'Bread')])));
    fireEvent.click(screen.getByRole('button', { name: 'Move Butter up' }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]).toEqual(['PUT', PATH, { linkedProductIds: [B, A] }, 'csrf']);
    await screen.findByText('Saved.');
    next(answer(view([link(B, 'Butter')])));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Bread' }));
    await waitFor(() => expect(puts()).toHaveLength(2));
    expect(puts()[1]?.[2]).toEqual({ linkedProductIds: [B] });
    await waitFor(() => expect(screen.queryByText('Bread')).toBeNull());
  });

  const found = (productId: string, name: string) => ({
    productId,
    name,
    productCode: `P-${name}`,
    primaryImageId: null,
    status: 'published',
    offerCount: 1,
  });
  const openPicker = async () => {
    fireEvent.click(await screen.findByRole('combobox', { name: 'Add to Picked products' }));
    await screen.findByRole('option', { name: /Draft cheese/ });
  };

  it('saves several ticks once, when the picker closes, and gives the focus back', async () => {
    catalogue = [found(C, 'Draft cheese'), found(B, 'Butter')];
    next(answer(view([])));
    show();
    await openPicker();
    fireEvent.click(screen.getByRole('option', { name: /Draft cheese/ }));
    fireEvent.click(screen.getByRole('option', { name: /Butter/ }));
    expect(puts()).toHaveLength(0);
    next(answer(view([link(C, 'Draft cheese'), link(B, 'Butter')])));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    // A browser drops the focus of a button that is switched off; jsdom keeps it.
    (document.activeElement as HTMLElement).blur();
    // The picks stay on screen while they are saved.
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    await screen.findByText('Saved.');
    expect(puts().map(([, , body]) => body)).toEqual([{ linkedProductIds: [C, B] }]);
    expect(document.activeElement).toBe(
      screen.getByRole('combobox', { name: 'Add to Picked products' }),
    );
  });

  it('gives the focus back to the row in use after each save: a dropped handle, a pressed button', async () => {
    // Rows of 50 px one under the other, for the drag to measure.
    const rects = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function rect(this: HTMLElement) {
        const row = this.closest('li');
        const at = row === null ? 0 : [...row.parentElement!.children].indexOf(row);
        return new DOMRect(0, at * 50, 300, 50);
      });
    // A browser drops the focus of a button that is switched off; jsdom keeps it.
    const dropFocus = () => (document.activeElement as HTMLElement).blur();
    const listed = [link(A, 'Bread'), link(B, 'Butter')];
    next(answer(view(listed)));
    show();
    await screen.findByText('Bread');
    const handle = screen.getByRole('button', { name: /^Drag Bread/ });
    handle.focus();
    const pause = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));
    fireEvent.keyDown(handle, { code: 'Space' });
    await pause();
    fireEvent.keyDown(document, { code: 'ArrowDown' });
    await pause();
    next(answer(view([...listed].reverse())));
    let release = holdSave();
    fireEvent.keyDown(document, { code: 'Space' });
    await waitFor(() => expect(puts()).toHaveLength(1));
    dropFocus();
    release();
    expect(puts()[0]?.[2]).toEqual({ linkedProductIds: [B, A] });
    await screen.findByText('Saved.');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Drag Bread/ }));

    catalogue = [found(C, 'Draft cheese')];
    await openPicker();
    fireEvent.click(screen.getByRole('option', { name: /Draft cheese/ }));
    const remove = screen.getByRole('button', { name: 'Remove Butter' });
    fireEvent.mouseDown(remove);
    remove.focus();
    fireEvent.mouseUp(remove);
    next(answer(view([link(A, 'Bread'), link(C, 'Draft cheese')])));
    release = holdSave();
    fireEvent.click(remove);
    await waitFor(() => expect(puts()).toHaveLength(2));
    dropFocus();
    release();
    expect(puts()[1]?.[2]).toEqual({ linkedProductIds: [A, C] });
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove Bread' })),
    );
    rects.mockRestore();
  });

  it('leaves the focus with someone who moved on while the last removal is saved', async () => {
    next(answer(view([link(A, 'Bread')])));
    show();
    const remove = await screen.findByRole('button', { name: 'Remove Bread' });
    const other = document.body.appendChild(document.createElement('input'));
    remove.focus();
    next(answer(view([])));
    const release = holdSave();
    fireEvent.click(remove);
    await waitFor(() => expect(puts()).toHaveLength(1));
    other.focus();
    release();
    await screen.findByText('Saved.');
    expect(document.activeElement).toBe(other);
    other.remove();
  });

  it('never offers the product itself, and explains a refused add', async () => {
    catalogue = [found(PRODUCT, 'This product'), found(C, 'Draft cheese')];
    next(answer(view([])));
    show();
    await openPicker();
    expect(screen.queryByText('This product')).toBeNull();
    next({
      ok: false,
      failure: {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'linkedProductIds.0', code: 'not-linkable' }] },
      },
    });
    fireEvent.click(screen.getByRole('option', { name: /Draft cheese/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await screen.findByText('Draft cheese is not published, so it cannot be added.');
    expect(puts()[0]?.[2]).toEqual({ linkedProductIds: [C] });
  });

  it('keeps the list on screen after a concurrent save, shows the other list and says why', async () => {
    next(answer(view([link(A, 'Bread'), link(B, 'Butter')])));
    show();
    await screen.findByText('Bread');
    next({ ok: false, failure: { status: 409, code: 'conflict.retry' } });
    next(answer(view([link(C, 'Cheese')])));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Bread' }));
    await screen.findByText(/Someone else changed this list meanwhile/);
    await screen.findByText('Cheese');
    expect(screen.queryByText('Loading related products…')).toBeNull();
    expect(
      call.mock.calls.filter(([method, path]) => method === 'GET' && path === PATH),
    ).toHaveLength(2);
  });

  it('offers a retry when the list cannot be read', async () => {
    next({ ok: false, failure: { status: 503, code: 'access.unavailable' } });
    show();
    await screen.findByText('Related products could not be loaded.');
    next(answer(view([link(A, 'Bread')])));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('Bread');
  });
});
