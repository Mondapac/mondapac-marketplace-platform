// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SegmentedControl } from './segmented-control.tsx';

const OPTIONS = [
  { value: 'required', label: 'Required' },
  { value: 'recommended', label: 'Recommended' },
  { value: 'optional', label: 'Optional' },
];

function Harness({ onChange }: { readonly onChange?: (value: string) => void }) {
  const [value, setValue] = useState('optional');
  return (
    <SegmentedControl
      label="Requirement for Brand"
      value={value}
      options={OPTIONS}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

afterEach(cleanup);

describe('SegmentedControl', () => {
  it('is a radio group named by its label with the chosen segment checked', () => {
    render(<Harness />);
    const group = screen.getByRole('radiogroup', { name: 'Requirement for Brand' });
    expect(group).toBeTruthy();
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    expect(screen.getByRole('radio', { name: 'Optional' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(screen.getByRole('radio', { name: 'Required' }).getAttribute('aria-checked')).toBe(
      'false',
    );
  });

  it('keeps one tab stop, on the chosen segment', () => {
    render(<Harness />);
    expect(screen.getByRole('radio', { name: 'Optional' }).tabIndex).toBe(0);
    expect(screen.getByRole('radio', { name: 'Required' }).tabIndex).toBe(-1);
  });

  it('chooses on click', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Required' }));
    expect(onChange).toHaveBeenCalledWith('required');
    expect(screen.getByRole('radio', { name: 'Required' }).getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it('moves and chooses with the arrow keys, wrapping at the ends, and Home and End', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Optional' }), { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith('required');
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Required' }), { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenLastCalledWith('optional');
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Optional' }), { key: 'Home' });
    expect(onChange).toHaveBeenLastCalledWith('required');
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Required' }), { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith('optional');
  });
});

describe('SegmentedControl with a segment that is off', () => {
  it('keeps it reachable by keyboard, says why and does not choose it', () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        label="Width"
        value="full"
        note="Widths of the page."
        options={[
          { value: 'full', label: 'Full' },
          { value: 'narrow', label: 'Narrow', disabled: true, reason: 'Only for one column.' },
        ]}
        onChange={onChange}
      />,
    );
    const off = screen.getByRole('radio', { name: 'Narrow' });
    expect(off.getAttribute('aria-disabled')).toBe('true');
    expect((off as HTMLButtonElement).disabled).toBe(false);
    const reason = document.getElementById(off.getAttribute('aria-describedby')!);
    expect(reason!.textContent?.trim()).toBe('Only for one column.');
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Full' }), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(off);
    fireEvent.click(off);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText('Widths of the page.')).toBeTruthy();
  });
});
