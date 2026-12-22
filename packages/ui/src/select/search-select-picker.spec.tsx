// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SearchSelect, type SearchSelectOption } from './search-select.tsx';

const lentils: SearchSelectOption = { value: 'l', label: 'Red lentils', image: '/photo/l' };
const dates: SearchSelectOption = {
  value: 'd',
  label: 'Dates',
  image: null,
  note: 'No seller yet',
};
const honey: SearchSelectOption = { value: 'h', label: 'Honey', image: null };

const media = (phone: boolean) => {
  window.matchMedia = ((query: string) => ({
    matches: phone,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
};
beforeEach(() => media(false));
afterEach(cleanup);

/** A picker as a page uses it: no chips, results in order, a footer with Done. */
function Picker({ max, onClose }: { readonly max?: number; readonly onClose?: () => void }) {
  const [value, setValue] = useState<readonly SearchSelectOption[]>([honey]);
  return (
    <SearchSelect
      multiple
      chips={false}
      keepOrder
      hideLabel
      label="Add products"
      placeholder="Add products…"
      alwaysSearch
      options={[lentils, dates, honey]}
      value={value}
      onChange={setValue}
      doneLabel="Done"
      footer="Showing 3 of 9"
      {...(max === undefined ? {} : { max })}
      {...(onClose === undefined ? {} : { onClose })}
    />
  );
}
const field = () => screen.getByRole('combobox', { name: 'Add products' });
const names = () => screen.getAllByRole('option').map((row) => row.textContent);

describe('SearchSelect as a picker (no chips, keepOrder, Done)', () => {
  it('ticks rows in place and keeps the list open and in order', () => {
    render(<Picker />);
    expect(field().textContent).toBe('Add products…');
    fireEvent.click(field());
    const before = names();
    fireEvent.click(screen.getByRole('option', { name: /Red lentils/ }));

    expect(names()).toEqual(before);
    expect(screen.getAllByRole('option').map((row) => row.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'true',
    ]);
    expect(screen.getByRole('listbox').getAttribute('aria-multiselectable')).toBe('true');
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    expect(screen.getByText('Showing 3 of 9')).toBeTruthy();
  });

  it('shows a row’s photo as decoration and its note as text', () => {
    render(<Picker />);
    fireEvent.click(field());
    const row = screen.getByRole('option', { name: /Red lentils/ });
    expect(row.querySelector('img')?.getAttribute('src')).toBe('/photo/l');
    expect(row.querySelector('img')?.getAttribute('alt')).toBe('');
    expect(screen.getByRole('option', { name: /Dates.*No seller yet/ })).toBeTruthy();
  });

  it('says why a row is off at the cap, and still lets a pick go', () => {
    render(<Picker max={1} />);
    fireEvent.click(field());
    const off = screen.getByRole('option', { name: /Red lentils/ });
    expect(off.getAttribute('aria-disabled')).toBe('true');
    const reason = document.getElementById(off.getAttribute('aria-describedby') ?? '');
    expect(reason?.textContent).toContain('1');
    fireEvent.click(screen.getByRole('option', { name: /Honey/ }));
    expect(off.getAttribute('aria-disabled')).toBeNull();
  });

  it('returns focus to the field on Done, Escape and Tab, and tells the caller each time', async () => {
    const onClose = vi.fn();
    render(<Picker onClose={onClose} />);
    const closers = [
      () => fireEvent.click(screen.getByRole('button', { name: 'Done' })),
      () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' }),
      () => fireEvent.keyDown(document.activeElement!, { key: 'Tab' }),
    ];
    for (const [index, closeIt] of closers.entries()) {
      fireEvent.click(field());
      await waitFor(() => expect(document.activeElement?.tagName).toBe('INPUT'));
      closeIt();
      expect(screen.queryByRole('listbox')).toBeNull();
      expect(document.activeElement).toBe(field());
      expect(onClose).toHaveBeenCalledTimes(index + 1);
    }
  });

  it('tells the caller when a click outside closes it', () => {
    const onClose = vi.fn();
    render(<Picker onClose={onClose} />);
    fireEvent.click(field());
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('is a modal sheet on a phone: Tab goes round inside it', async () => {
    media(true);
    render(<Picker />);
    fireEvent.click(field());
    expect(screen.getByRole('dialog', { name: 'Add products' }).getAttribute('aria-modal')).toBe(
      'true',
    );
    await waitFor(() => expect(document.activeElement?.tagName).toBe('INPUT'));
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Done' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(document.activeElement?.tagName).toBe('INPUT');
    expect(screen.getByRole('listbox')).toBeTruthy();
  });
});

describe('SearchSelect with a server search', () => {
  it('ignores Enter until the options answer the typed text', () => {
    for (const multiple of [true, false]) {
      const onChange = vi.fn();
      const shared = { label: 'Products', onSearch: () => {}, onChange, options: [lentils] };
      const view = (optionsFor: string) =>
        multiple ? (
          <SearchSelect {...shared} multiple value={[]} optionsFor={optionsFor} />
        ) : (
          <SearchSelect {...shared} value={null} optionsFor={optionsFor} />
        );
      const { rerender, unmount } = render(view(''));
      fireEvent.click(screen.getByRole('combobox', { name: 'Products' }));
      const box = document.querySelector('input')!;
      fireEvent.change(box, { target: { value: 'honey ' } });
      fireEvent.keyDown(box, { key: 'Enter' });
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByRole('listbox')).toBeTruthy();
      rerender(view('honey'));
      fireEvent.keyDown(box, { key: 'Enter' });
      expect(onChange).toHaveBeenCalledTimes(1);
      unmount();
    }
  });
});

describe('SearchSelect elsewhere', () => {
  it('still lists the picks first and shows them as chips by default', () => {
    render(
      <SearchSelect
        multiple
        label="Tags"
        options={[lentils, dates, honey]}
        value={[honey]}
        onChange={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: 'Remove Honey' })).toBeTruthy();
    fireEvent.click(screen.getByRole('combobox', { name: 'Tags' }));
    expect(names()[0]).toContain('Honey');
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
  });
});
