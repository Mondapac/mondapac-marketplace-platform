// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useConfirm } from './use-confirm.tsx';

beforeEach(() => {
  // jsdom has no modal <dialog>.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

/** Two rows; removing one moves the focus to the other, as the editors do. */
function Rows() {
  const [rows, setRows] = useState(['Dates', 'Honey']);
  const confirm = useConfirm();
  return (
    <>
      {confirm.dialog}
      {rows.map((row) => (
        <button
          key={row}
          type="button"
          onClick={() =>
            confirm.ask({
              title: `Remove ${row}?`,
              body: 'Nothing changes until you save.',
              confirmLabel: 'Remove',
              cancelLabel: 'Cancel',
              onConfirm: () => {
                setRows((current) => current.filter((other) => other !== row));
                screen.getByRole('button', { name: 'Honey' }).focus();
              },
            })
          }
        >
          {row}
        </button>
      ))}
    </>
  );
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const settle = () => act(() => new Promise<void>((done) => setTimeout(done, 0)));

describe('useConfirm', () => {
  it('runs the step only after Confirm, and the focus the step sets stays', async () => {
    render(<Rows />);
    press('Dates');
    expect(screen.getByRole('dialog', { name: 'Remove Dates?' })).toBeTruthy();
    await settle();
    expect(screen.getByRole('button', { name: 'Dates' })).toBeTruthy();
    press('Remove');
    await settle();
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Dates' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Honey' }));
  });

  it('changes nothing on Cancel, also when a second question follows', async () => {
    render(<Rows />);
    press('Dates');
    press('Cancel');
    await settle();
    expect(screen.getByRole('button', { name: 'Dates' })).toBeTruthy();
    press('Honey');
    press('Cancel');
    await settle();
    expect(screen.getAllByRole('button')).toHaveLength(2);
  });
});
