// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SuggestField, type SuggestOption } from './suggest-field.tsx';

afterEach(cleanup);

const OPTIONS: SuggestOption[] = [
  { value: 'Acme', label: 'Acme' },
  { value: 'Fuji Foods', label: 'Fuji Foods', description: 'Also written as Acmeo' },
];

function Harness({ onSearch, onPick }: { onSearch?: (text: string) => void; onPick?: () => void }) {
  const [value, setValue] = useState('');
  return (
    <SuggestField
      label="Brand"
      value={value}
      onChange={setValue}
      options={OPTIONS}
      {...(onSearch === undefined ? {} : { onSearch })}
      {...(onPick === undefined ? {} : { onPick })}
    />
  );
}

describe('SuggestField', () => {
  it('is a combobox that opens its list on focus and searches the text', () => {
    const onSearch = vi.fn();
    render(<Harness onSearch={onSearch} />);
    const input = screen.getByRole('combobox', { name: 'Brand' });
    expect(input.getAttribute('aria-expanded')).toBe('false');
    fireEvent.focus(input);
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(onSearch).toHaveBeenLastCalledWith('');
    fireEvent.change(input, { target: { value: 'ac' } });
    expect(onSearch).toHaveBeenLastCalledWith('ac');
    expect(screen.getAllByRole('option')).toHaveLength(2);
    expect(screen.getByText('Also written as Acmeo')).toBeTruthy();
  });

  it('keeps any typed text and picks with arrows and Enter', () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    const input = screen.getByRole<HTMLInputElement>('combobox', { name: 'Brand' });
    fireEvent.change(input, { target: { value: 'My Own Label' } });
    expect(input.value).toBe('My Own Label');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[1]!.id);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input.value).toBe('Fuji Foods');
    expect(onPick).toHaveBeenCalledWith(OPTIONS[1]);
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('picks with a click and closes with Escape', () => {
    render(<Harness />);
    const input = screen.getByRole<HTMLInputElement>('combobox', { name: 'Brand' });
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.getAttribute('aria-expanded')).toBe('false');
    fireEvent.focus(input);
    fireEvent.click(screen.getAllByRole('option')[0]!);
    expect(input.value).toBe('Acme');
  });
});
