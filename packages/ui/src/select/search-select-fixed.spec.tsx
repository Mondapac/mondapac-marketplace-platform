// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ListFilterPanel } from '../list/list-filter-panel.tsx';
import { Popover } from '../overlay/popover.tsx';
import { SearchSelect } from './search-select.tsx';

const onChange = vi.fn();
const select = (
  <SearchSelect
    label="Brand"
    options={[
      { value: 'a', label: 'Al Noor' },
      { value: 'b', label: 'Baraka' },
    ]}
    fixed={{
      label: 'Without a brand',
      options: [
        { value: 'none', label: 'No brand typed' },
        { value: 'unlinked', label: 'Typed, not linked' },
      ],
    }}
    alwaysSearch
    value={null}
    onChange={onChange}
  />
);
const openList = () => {
  fireEvent.click(screen.getByRole('combobox', { name: 'Brand' }));
  return screen.getByRole('combobox', { name: 'Search' });
};

beforeEach(() => {
  onChange.mockClear();
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

describe('SearchSelect with fixed choices', () => {
  it('keeps them under their heading whatever is typed', () => {
    render(select);
    fireEvent.change(openList(), { target: { value: 'typed' } });
    expect(screen.getByText('No results')).toBeTruthy();
    const group = within(screen.getByRole('listbox')).getByRole('group', {
      name: 'Without a brand',
    });
    expect(within(group).getAllByRole('option')).toHaveLength(2);
  });

  it('never picks one with Enter after a text nothing has, unless the arrows went there', () => {
    render(select);
    const search = openList();
    fireEvent.change(search, { target: { value: 'zzz' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith({ value: 'none', label: 'No brand typed' });
  });

  it('goes from the last option to the first fixed choice with the arrows', () => {
    render(select);
    const search = openList();
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    const active = document.getElementById(search.getAttribute('aria-activedescendant')!);
    expect(active?.textContent).toBe('No brand typed');
  });
});

describe('SearchSelect as the value of a filter panel in a popover', () => {
  it('lets a choice be pressed, and Escape close the list only', () => {
    const onApply = vi.fn();
    render(
      <Popover label="Filter" icon="sliders">
        {(close) => (
          <ListFilterPanel
            fields={[{ id: 'brand', label: 'Brand', options: [], control: () => select }]}
            values={{ brand: 'a' }}
            labels={{
              title: 'Filter',
              matchAll: 'All',
              field: 'Field',
              fieldPlaceholder: 'Field',
              is: 'is',
              value: 'Value',
              valuePlaceholder: 'Value',
              remove: 'Remove',
              add: 'Add',
              cancel: 'Cancel',
              apply: 'Apply',
            }}
            onApply={onApply}
            close={close}
          />
        )}
      </Popover>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    fireEvent.keyDown(openList(), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Filter' })).toBeTruthy();
    openList();
    const option = screen.getByRole('option', { name: 'Typed, not linked' });
    fireEvent.mouseDown(option);
    fireEvent.click(option);
    expect(onChange).toHaveBeenCalledWith({ value: 'unlinked', label: 'Typed, not linked' });
    expect(screen.getByRole('dialog', { name: 'Filter' })).toBeTruthy();
  });
});
