// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ChoiceChips } from './choice-chips.tsx';

afterEach(cleanup);

const options = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta' },
  { value: 'c', label: 'Gamma' },
];

function Harness() {
  const [value, setValue] = useState('a');
  return <ChoiceChips label="Setting" value={value} options={options} onChange={setValue} />;
}

describe('ChoiceChips', () => {
  it('is a named radio group whose chosen chip is the one tab stop and carries a check', () => {
    render(<Harness />);
    const group = screen.getByRole('radiogroup', { name: 'Setting' });
    const radios = screen.getAllByRole('radio');
    expect(group).toBeTruthy();
    expect(radios.map((r) => [r.getAttribute('aria-checked'), r.tabIndex])).toEqual([
      ['true', 0],
      ['false', -1],
      ['false', -1],
    ]);
    expect(radios[0]?.querySelector('svg')).not.toBeNull();
    expect(radios[1]?.querySelector('svg')).toBeNull();
  });

  it('moves and chooses with the arrow keys, wraps, and goes to the ends with Home and End', () => {
    render(<Harness />);
    const radio = (name: string) => screen.getByRole('radio', { name });
    fireEvent.keyDown(radio('Alpha'), { key: 'ArrowRight' });
    expect(radio('Beta').getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(radio('Beta'));
    fireEvent.keyDown(radio('Beta'), { key: 'End' });
    expect(radio('Gamma').getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(radio('Gamma'), { key: 'ArrowRight' });
    expect(radio('Alpha').getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(radio('Alpha'), { key: 'ArrowLeft' });
    expect(radio('Gamma').getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(radio('Gamma'), { key: 'Home' });
    expect(radio('Alpha').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(radio('Beta'));
    expect(radio('Beta').getAttribute('aria-checked')).toBe('true');
  });
});
