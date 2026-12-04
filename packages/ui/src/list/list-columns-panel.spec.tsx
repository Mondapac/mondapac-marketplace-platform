// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ListColumnsPanel } from './list-columns-panel.tsx';

afterEach(() => cleanup());

const labels = {
  title: 'Columns',
  help: 'Choose columns',
  always: 'Always shown',
  up: (column: string) => `Move ${column} up`,
  down: (column: string) => `Move ${column} down`,
  reset: 'Reset',
  save: 'Save',
};

function mount(onSave = vi.fn()) {
  render(
    <ListColumnsPanel
      columns={['store']}
      optional={['store', 'customer']}
      defaults={['store']}
      fixed={[{ id: 'order', label: 'Order' }]}
      optionalLabel={(column) => column}
      labels={labels}
      onSave={onSave}
      close={vi.fn()}
    />,
  );
  return onSave;
}

describe('ListColumnsPanel (BUG-F18)', () => {
  it('keeps Save in view and says so when a choice is not saved yet', () => {
    mount();
    expect(screen.getByRole('button', { name: 'Save' }).parentElement?.className).toContain(
      'sticky bottom-0',
    );
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'customer' }));
    expect(screen.getByRole('status').textContent).toBe('Not saved yet');
    fireEvent.click(screen.getByRole('checkbox', { name: 'customer' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('saves the choice in order', () => {
    const onSave = mount();
    fireEvent.click(screen.getByRole('checkbox', { name: 'customer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith(['store', 'customer']);
  });
});
