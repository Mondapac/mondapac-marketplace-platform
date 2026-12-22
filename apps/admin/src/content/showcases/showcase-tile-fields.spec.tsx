// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { ShowcaseBrandField } from './showcase-brand-field.tsx';
import { ShowcaseCategoryField } from './showcase-category-field.tsx';

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-00000000000${n}`;
const brand = (n: number, name: string, over: object = {}) => ({
  id: id(n),
  name,
  status: 'active',
  logoImageId: null,
  productCount: 3,
  ...over,
});
const brands = [
  brand(1, 'Al Barakah', { logoImageId: 'logo1' }),
  brand(2, 'New Farm', { productCount: 0 }),
  brand(3, 'Old Mill', { status: 'archived' }),
];
const choice = (n: number, name: string, over: object = {}) => ({
  id: id(n),
  level: 3,
  name,
  path: ['Pantry', name],
  general: false,
  status: 'active' as const,
  ...over,
});
const ready = {
  state: 'ready' as const,
  choices: [
    choice(1, 'Dates'),
    choice(2, 'Rice'),
    choice(3, 'Rice', { path: ['Frozen', 'Rice'] }),
    choice(4, 'Gifts', { status: 'hidden' }),
  ],
};

const changes = vi.fn();
function Holder({
  start,
  children,
}: {
  readonly start: readonly string[];
  readonly children: (ids: readonly string[], set: (ids: string[]) => void) => ReactNode;
}) {
  const [ids, setIds] = useState(start);
  return (
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {children(ids, (next) => {
        changes(next);
        setIds(next);
      })}
    </NextIntlClientProvider>
  );
}
const showBrands = (start: readonly string[], max = 24) =>
  render(
    <Holder start={start}>
      {(ids, onChange) => (
        <ShowcaseBrandField
          label={max === 1 ? 'Brand' : 'Chosen brands'}
          ids={ids}
          max={max}
          ordered={max > 1}
          disabled={false}
          onChange={onChange}
        />
      )}
    </Holder>,
  );
const retry = vi.fn();
const showCategories = (start: readonly string[], max = 16, categories: object = ready) =>
  render(
    <Holder start={start}>
      {(ids, onChange) => (
        <ShowcaseCategoryField
          label={max === 1 ? 'Category' : 'Chosen categories'}
          ids={ids}
          max={max}
          ordered={max > 1}
          disabled={false}
          categories={categories as never}
          onRetry={retry}
          onChange={onChange}
        />
      )}
    </Holder>,
  );
const openPicker = (name: string) => fireEvent.click(screen.getByRole('combobox', { name }));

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
    const items = brands.filter((row) =>
      wanted === undefined ? row.status === 'active' : wanted.includes(row.id),
    );
    return Promise.resolve({
      ok: true,
      status: 200,
      body: { items, total: items.length },
    } as never);
  });
});
afterEach(cleanup);

describe('ShowcaseBrandField', () => {
  it('offers active brands with their logos and ticks several', async () => {
    showBrands([]);
    openPicker('Add to Chosen brands');
    const row = await screen.findByRole('option', { name: /Al Barakah/ });
    expect(row.querySelector('img')?.getAttribute('src')).toBe(
      '/api/catalog/admin/brands/images/logo1/l256',
    );
    fireEvent.click(row);
    fireEvent.click(screen.getByRole('option', { name: /New Farm.*No products yet/ }));
    expect(changes).toHaveBeenLastCalledWith([id(1), id(2)]);
    expect(call.mock.calls.map(([, path]) => path)).toEqual([
      'catalog/admin/brands?status=active&pageSize=20',
    ]);
  });

  it('names the brands a draft holds, also ones buyers do not see', async () => {
    showBrands([id(1), id(3), id(9)]);
    await screen.findByText('Al Barakah');
    const [, archived, unknown] = screen.getAllByRole('listitem');
    expect(within(archived!).getByText('Old Mill')).toBeTruthy();
    expect(within(archived!).getByText('Not shown')).toBeTruthy();
    expect(within(unknown!).getByText('Brand 00000009')).toBeTruthy();
  });

  it('holds one brand as the source of a showcase, and lets it go', async () => {
    showBrands([], 1);
    openPicker('Brand');
    fireEvent.change(screen.getByRole('combobox', { name: 'Search brands by name' }), {
      target: { value: 'al b' },
    });
    await waitFor(() =>
      expect(call.mock.calls.at(-1)?.[1]).toBe(
        'catalog/admin/brands?status=active&q=al%20b&pageSize=20',
      ),
    );
    fireEvent.click(await screen.findByRole('option', { name: /Al Barakah/ }));
    expect(changes).toHaveBeenLastCalledWith([id(1)]);
    expect(screen.getByRole('combobox', { name: 'Brand' }).textContent).toBe('Al Barakah');
    openPicker('Brand');
    fireEvent.click(screen.getByRole('option', { name: 'Clear' }));
    expect(changes).toHaveBeenLastCalledWith([]);
  });
});

describe('ShowcaseCategoryField', () => {
  it('finds categories by name or by the path above them, without asking the server', () => {
    showCategories([]);
    openPicker('Add to Chosen categories');
    fireEvent.change(screen.getByRole('combobox', { name: 'Search categories by name' }), {
      target: { value: 'frozen' },
    });
    const [only, ...rest] = screen.getAllByRole('option');
    expect(rest).toEqual([]);
    expect(only!.textContent).toBe('RiceFrozen');
    fireEvent.click(only!);
    expect(changes).toHaveBeenLastCalledWith([id(3)]);
    expect(call).not.toHaveBeenCalled();
  });

  it('shows the path of each pick, marks a hidden one and moves them', () => {
    showCategories([id(2), id(3), id(4)]);
    const [pantry, frozen, hidden] = screen.getAllByRole('listitem');
    expect(within(pantry!).getByText('Pantry')).toBeTruthy();
    expect(within(frozen!).getByText('Frozen')).toBeTruthy();
    expect(within(hidden!).getByText('Not shown')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Move Pantry › Gifts up' }));
    expect(changes).toHaveBeenLastCalledWith([id(2), id(4), id(3)]);
  });

  it('says that the list could not be read and reads it again on request', () => {
    showCategories([], 1, { state: 'failed' });
    // In place, and again in the dropdown.
    expect(screen.getByText('The categories could not be read.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    openPicker('Category');
    fireEvent.click(screen.getAllByRole('button', { name: 'Try again' })[1]!);
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it('shows the path and the warning of the one category a showcase uses, also when closed', () => {
    showCategories([id(4)], 1);
    const field = screen.getByRole('combobox', { name: 'Category' });
    expect(field.textContent).toBe('GiftsPantryNot shown');
  });

  it('keeps a pick it cannot name yet while the list loads, and says one that is gone', () => {
    const loading = showCategories([id(9)], 16, { state: 'loading' });
    expect(screen.getByText('Category 00000009')).toBeTruthy();
    expect(screen.queryByText('Not shown')).toBeNull();
    openPicker('Add to Chosen categories');
    expect(screen.queryByText('No categories found.')).toBeNull();
    loading.unmount();
    showCategories([id(9)]);
    expect(screen.getByText('Not shown')).toBeTruthy();
  });

  it('takes no more than the most allowed', () => {
    showCategories([id(1)], 2);
    openPicker('Add to Chosen categories');
    const [, pantry, frozen] = screen.getAllByRole('option');
    fireEvent.click(pantry!);
    fireEvent.click(frozen!);
    expect(changes.mock.calls).toEqual([[[id(1), id(2)]]]);
    expect(frozen!.getAttribute('aria-disabled')).toBe('true');
  });
});
