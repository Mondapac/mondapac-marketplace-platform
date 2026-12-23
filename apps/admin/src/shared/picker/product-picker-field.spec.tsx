// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { ProductPickerField } from './product-picker-field.tsx';

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-00000000000${n}`;
const product = (n: number, name: string | null, over: object = {}) => ({
  productId: id(n),
  productCode: `P-${n}`,
  name,
  primaryImageId: null,
  status: 'published',
  offerCount: 2,
  ...over,
});
const shop = [
  product(1, 'Red lentils', { primaryImageId: 'img1' }),
  product(2, 'Dates', { offerCount: 0 }),
  product(3, 'Honey'),
  product(4, null, { status: 'withdrawn' }),
];
const asked = (part: string) =>
  call.mock.calls.map(([, path]) => path).filter((path) => path.includes(part));

const changes = vi.fn();
function Field(over: Partial<Parameters<typeof ProductPickerField>[0]>) {
  const [ids, setIds] = useState<readonly string[]>(over.ids ?? []);
  return (
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <ProductPickerField
        label="Chosen products"
        max={24}
        ordered
        disabled={false}
        {...over}
        ids={ids}
        onChange={(next) => {
          changes(next);
          setIds(next);
        }}
      />
    </NextIntlClientProvider>
  );
}
const open = async () => {
  fireEvent.click(screen.getByRole('combobox', { name: 'Add to Chosen products' }));
  await screen.findByRole('option', { name: /Red lentils/ });
};
const rows = () => screen.getAllByRole('listitem').map((row) => row.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  call.mockImplementation((_method, path) => {
    const wanted = /ids=([^&]+)/.exec(path)?.[1]?.split(',');
    const items = shop.filter((row) =>
      wanted === undefined ? row.status === 'published' : wanted.includes(row.productId),
    );
    return Promise.resolve({
      ok: true,
      status: 200,
      body: { items, total: wanted === undefined ? 134 : items.length },
    } as never);
  });
});
afterEach(cleanup);

describe('ProductPickerField', () => {
  it('ticks several products in one opening; each joins the list at once', async () => {
    render(<Field />);
    await open();
    fireEvent.click(screen.getByRole('option', { name: /Red lentils/ }));
    fireEvent.click(screen.getByRole('option', { name: /Honey/ }));

    expect(changes.mock.calls).toEqual([[[id(1)]], [[id(1), id(3)]]]);
    expect(rows()).toEqual([
      expect.stringContaining('Red lentils'),
      expect.stringContaining('Honey'),
    ]);
    expect(screen.getByText('2 of 24')).toBeTruthy();
    expect(
      screen.getByText('2 of 24 · Showing 3 of 134. Type more to narrow it down.'),
    ).toBeTruthy();
    // Names come from the search itself: nothing is looked up again.
    expect(asked('ids=')).toEqual([]);
  });

  it('offers the latest changed products first, then the matches of the text', async () => {
    render(<Field />);
    await open();
    expect(asked('sort=updated')).toHaveLength(1);
    fireEvent.change(screen.getByRole('combobox', { name: 'Search products by name' }), {
      target: { value: 'red lentils' },
    });
    await waitFor(() => expect(asked('q=red%20lentils')).toHaveLength(1));
  });

  it('names the products a draft already holds, with why buyers do not see one', async () => {
    render(<Field ids={[id(1), id(2), id(4), id(9)]} />);
    await screen.findByText('Red lentils');
    expect(asked('ids=')).toEqual([
      `catalog/admin/products?view=all&ids=${[1, 2, 4, 9].map(id).join(',')}&pageSize=100`,
    ]);
    const [lentils, dates, unnamed, unknown] = screen.getAllByRole('listitem');
    expect(lentils!.querySelector('img')?.getAttribute('src')).toBe(
      `/api/catalog/admin/products/${id(1)}/images/img1/thumb`,
    );
    expect(within(dates!).getByText('No seller yet')).toBeTruthy();
    expect(within(unnamed!).getByText('P-4')).toBeTruthy();
    expect(within(unnamed!).getByText('Not shown')).toBeTruthy();
    expect(within(unknown!).getByText('Product 00000009')).toBeTruthy();
    expect(within(unknown!).getByText('Not shown')).toBeTruthy();
  });

  it('moves and removes with named buttons, says so and keeps the focus in the list', async () => {
    render(<Field ids={[id(1), id(3)]} />);
    await screen.findByText('Honey');
    fireEvent.click(screen.getByRole('button', { name: 'Move Honey up' }));
    expect(changes).toHaveBeenLastCalledWith([id(3), id(1)]);
    expect(screen.getByText('Honey moved to position 1 of 2.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move Honey down' }));

    fireEvent.click(screen.getByRole('button', { name: 'Remove Honey' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove Red lentils' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Red lentils' }));
    expect(document.activeElement).toBe(
      screen.getByRole('combobox', { name: 'Add to Chosen products' }),
    );
  });

  it('has a drag handle on each row only where the order matters and there is something to order', async () => {
    const { unmount } = render(<Field ids={[id(1), id(3)]} />);
    await screen.findByText('Honey');
    expect(screen.getAllByRole('button', { name: /^Drag .* to change the order$/ })).toHaveLength(
      2,
    );
    unmount();
    const unordered = render(<Field ids={[id(1), id(3)]} ordered={false} />);
    await screen.findByText('Honey');
    expect(screen.queryByRole('button', { name: /^Drag|^Move/ })).toBeNull();
    unordered.unmount();
    render(<Field ids={[id(1)]} />);
    await screen.findByText('Red lentils');
    expect(screen.queryByRole('button', { name: /^Drag/ })).toBeNull();
  });

  it('sends the ticks and the row button pressed over them as one change', async () => {
    render(<Field ids={[id(1)]} commitOnClose />);
    await open();
    fireEvent.click(screen.getByRole('option', { name: /Honey/ }));
    // A real press: the mousedown closes the dropdown before the click lands.
    const button = screen.getByRole('button', { name: 'Remove Red lentils' });
    fireEvent.mouseDown(button);
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.mouseUp(button);
    fireEvent.click(button);
    await waitFor(() => expect(changes).toHaveBeenCalled());
    expect(changes.mock.calls).toEqual([[[id(3)]]]);
  });

  it('hands the ticks over once, when the list closes, for a caller that saves each change', async () => {
    render(<Field commitOnClose />);
    await open();
    fireEvent.click(screen.getByRole('option', { name: /Red lentils/ }));
    fireEvent.click(screen.getByRole('option', { name: /Honey/ }));
    expect(changes).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(changes.mock.calls).toEqual([[[id(1), id(3)]]]);
  });

  it('hands the ticks over when the page is left, and keeps a removal made meanwhile', async () => {
    const { unmount } = render(<Field ids={[id(1)]} commitOnClose />);
    await open();
    fireEvent.click(screen.getByRole('option', { name: /Honey/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Red lentils' }));
    expect(changes).not.toHaveBeenCalled();
    unmount();
    expect(changes.mock.calls).toEqual([[[id(3)]]]);
  });

  it('looks up more than 100 products in parts, and asks again after a failure', async () => {
    call.mockResolvedValueOnce({ ok: false, failure: { code: 'x' } } as never);
    const many = Array.from({ length: 101 }, (_, n) =>
      n === 0 ? id(1) : `0190a000-0000-7000-8000-${String(n).padStart(12, '1')}`,
    );
    render(<Field ids={many} max={200} ordered={false} />);
    await waitFor(() => expect(asked('ids=')).toHaveLength(2));
    await waitFor(() => expect(screen.getAllByText('Not shown')).toHaveLength(1));
    expect(screen.queryByText('Red lentils')).toBeNull();
    await open();
    await screen.findByText('Red lentils', { selector: 'li *' });
    expect(asked('ids=')).toHaveLength(3);
  });

  it('keeps the answer of the last text when an older one arrives later, and the earlier ticks', async () => {
    let late: (value: unknown) => void = () => {};
    render(<Field />);
    await open();
    fireEvent.click(screen.getByRole('option', { name: /Red lentils/ }));
    const box = screen.getByRole('combobox', { name: 'Search products by name' });
    const answer = (n: number, name: string) =>
      ({ ok: true, status: 200, body: { items: [product(n, name)], total: 1 } }) as never;
    call.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)) as never);
    fireEvent.change(box, { target: { value: 'da' } });
    await waitFor(() => expect(asked('q=da')).toHaveLength(1));
    call.mockResolvedValueOnce(answer(3, 'Honey'));
    fireEvent.change(box, { target: { value: 'honey' } });
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));
    late(answer(2, 'Dates'));
    await Promise.resolve();
    expect(screen.queryByRole('option', { name: /Dates/ })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: /Honey/ }));
    expect(changes).toHaveBeenLastCalledWith([id(1), id(3)]);
  });

  it('never offers an excluded product, and says how many picks buyers see', async () => {
    render(<Field ids={[id(1), id(2)]} shown={1} excludeIds={[id(3)]} />);
    await open();
    expect(screen.queryByRole('option', { name: /Honey/ })).toBeNull();
    expect(screen.getByText(/Buyers see the first 1\./)).toBeTruthy();
  });

  it('offers a retry when the search fails', async () => {
    call.mockResolvedValueOnce({ ok: false, failure: { code: 'x' } } as never);
    render(<Field />);
    fireEvent.click(screen.getByRole('combobox', { name: 'Add to Chosen products' }));
    await screen.findByText('The search failed. Try again.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('option', { name: /Red lentils/ })).toBeTruthy();
  });
});
