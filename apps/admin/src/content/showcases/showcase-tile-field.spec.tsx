// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { ShowcaseTileField } from './showcase-tile-field.tsx';

const call = vi.mocked(callApi);
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const categories = {
  state: 'ready' as const,
  choices: [
    { id: 'c1', level: 3, name: 'Dates', path: ['Pantry', 'Dates'] },
    { id: 'c2', level: 3, name: 'Rice', path: ['Pantry', 'Rice'] },
  ],
};

const remember = vi.fn();
const brandNames = { nameOf: (id: string) => (id === 'b0' ? 'Known Brand' : null), remember };

function mount(props: Partial<Parameters<typeof ShowcaseTileField>[0]> = {}) {
  const onChange = vi.fn();
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <ShowcaseTileField
        kind="category"
        ids={['c1']}
        max={16}
        error={undefined}
        disabled={false}
        categories={categories as never}
        brandNames={brandNames}
        onChange={onChange}
        {...props}
      />
    </NextIntlClientProvider>,
  );
  return onChange;
}

describe('the chosen brands or categories of a tile showcase', () => {
  it('names a category from the list, adds another, moves and removes', () => {
    const onChange = mount({ ids: ['c1', 'c2'] });
    expect(screen.getByText('Pantry › Dates')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Move Pantry › Rice up' }));
    expect(onChange).toHaveBeenLastCalledWith(['c2', 'c1']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Pantry › Dates' }));
    expect(onChange).toHaveBeenLastCalledWith(['c2']);
  });

  it('adds a category the list does not hold yet', () => {
    const onChange = mount();
    fireEvent.change(screen.getByLabelText('Add a category'), { target: { value: 'c2' } });
    expect(onChange).toHaveBeenCalledWith(['c1', 'c2']);
  });

  it('shows a short id for a category the list does not name', () => {
    mount({ ids: ['c9c9c9c9-1111'] });
    expect(screen.getByText(/Category c9c9c9c9/u)).toBeTruthy();
  });

  it('finds a brand by name and adds it', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { items: [{ id: 'b1', name: 'Al Barakah' }] },
    });
    const onChange = mount({ kind: 'brand', ids: [] });
    fireEvent.change(screen.getByLabelText('Search brands by name'), { target: { value: 'al' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    expect(call.mock.calls[0]?.[1]).toBe('catalog/admin/brands?q=al&pageSize=8');
    expect(onChange).toHaveBeenCalledWith(['b1']);
    expect(remember).toHaveBeenCalledWith('b1', 'Al Barakah');
  });

  it('names a brand from the lookup and shows a short id for one it cannot name', () => {
    mount({ kind: 'brand', ids: ['b0', 'b9b9b9b9-2222'] });
    expect(screen.getByText('Known Brand')).toBeTruthy();
    expect(screen.getByText(/Brand b9b9b9b9/u)).toBeTruthy();
  });

  it('stops offering more when the list is full', () => {
    mount({ ids: ['c1', 'c2'], max: 2 });
    expect(screen.getByText('The list is full (2).')).toBeTruthy();
    expect(screen.queryByLabelText('Add a category')).toBeNull();
  });
});
