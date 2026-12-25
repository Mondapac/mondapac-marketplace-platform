// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Menu } from './menu.tsx';

afterEach(cleanup);

describe('Menu items with a help line', () => {
  it('shows what a choice does, and for one that is off the reason in its place', () => {
    const pick = vi.fn();
    render(
      <Menu
        label="Open. Store status"
        text={<strong>Open</strong>}
        width="wide"
        items={[
          { id: 'open', label: 'Open', help: 'Take orders', checked: true, onSelect: pick },
          {
            id: 'pause',
            label: 'Paused',
            help: 'Stop orders',
            checked: false,
            disabled: true,
            reason: 'Closed already',
            onSelect: pick,
          },
        ]}
      />,
    );
    const trigger = screen.getByRole('button', { name: 'Open. Store status' });
    expect(trigger.querySelector('strong')?.textContent).toBe('Open');
    fireEvent.click(trigger);
    expect(screen.getByText('Take orders')).toBeTruthy();
    expect(screen.getByText('Closed already')).toBeTruthy();
    expect(screen.queryByText('Stop orders')).toBeNull();
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^Paused/ }));
    expect(pick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^Open/ }));
    expect(pick).toHaveBeenCalledTimes(1);
  });
});
