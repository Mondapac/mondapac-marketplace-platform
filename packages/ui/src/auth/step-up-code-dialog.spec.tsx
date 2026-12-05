// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  StepUpCodeDialog,
  stepUpClockOf,
  type StepUpCodeDialogLabels,
  type StepUpCodeOutcome,
} from './step-up-code-dialog.tsx';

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

const labels: StepUpCodeDialogLabels = {
  title: 'Confirm it is you',
  titleBackup: 'Use a backup code',
  body: 'Enter the code to go on.',
  bodyBackup: 'Enter a backup code to go on.',
  waitNote: 'Wait for a new code.',
  code: '6-digit code',
  backupCode: 'Backup code',
  digit: (position, total) => `Digit ${position} of ${total}`,
  verify: 'Verify',
  checking: 'Checking…',
  cancel: 'Cancel',
  useBackup: 'Use a backup code instead',
  useApp: 'Use the app code instead',
  required: 'Enter your code.',
  incomplete: (length) => `Enter all ${length} digits.`,
  invalid: 'That code is not right.',
  throttled: (minutes) => `Too many wrong codes. Try again in ${minutes} minutes.`,
  throttledClock: (clock) => `(${clock} left)`,
};

const boxes = () => screen.getAllByRole('textbox', { name: /Digit \d of 6/ });
const paste = (code: string) =>
  fireEvent.paste(boxes()[0] as HTMLElement, { clipboardData: { getData: () => code } });

function mount(onSubmit: (code: string, backup: boolean) => Promise<StepUpCodeOutcome>) {
  const onCancel = vi.fn();
  render(<StepUpCodeDialog labels={labels} onSubmit={onSubmit} onCancel={onCancel} />);
  return onCancel;
}

describe('StepUpCodeDialog', () => {
  it('sends the code when the sixth digit is in, and stays busy once it is accepted', async () => {
    const submit = vi.fn().mockResolvedValue({ kind: 'verified' });
    mount(submit);
    expect(screen.getByRole('dialog', { name: 'Confirm it is you' }).textContent).toContain(
      'Wait for a new code.',
    );
    paste('123 456');
    await waitFor(() => expect(submit).toHaveBeenCalledWith('123456', false));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Cancel' }).disabled).toBe(true);
  });

  it('never sends part of an app code', () => {
    const submit = vi.fn();
    mount(submit);
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(screen.getByText('Enter your code.')).toBeTruthy();
    fireEvent.change(boxes()[0] as HTMLElement, { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(screen.getByText('Enter all 6 digits.')).toBeTruthy();
    expect(submit).not.toHaveBeenCalled();
  });

  it('clears the boxes on a wrong code and keeps what was typed on another problem', async () => {
    const submit = vi
      .fn()
      .mockResolvedValueOnce({ kind: 'invalid' })
      .mockResolvedValueOnce({ kind: 'problem', message: 'Payments are not available.' });
    mount(submit);
    paste('111111');
    expect(await screen.findByText('That code is not right.')).toBeTruthy();
    expect(boxes().every((box) => (box as HTMLInputElement).value === '')).toBe(true);
    paste('222222');
    expect(await screen.findByText('Payments are not available.')).toBeTruthy();
    expect(
      boxes()
        .map((box) => (box as HTMLInputElement).value)
        .join(''),
    ).toBe('222222');
  });

  it('takes a backup code, with spaces and hyphens removed', async () => {
    const submit = vi.fn().mockResolvedValue({ kind: 'verified' });
    mount(submit);
    fireEvent.click(screen.getByRole('button', { name: 'Use a backup code instead' }));
    expect(screen.getByRole('dialog', { name: 'Use a backup code' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Backup code'), { target: { value: 'AAAAA-BBBBB' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(submit).toHaveBeenCalledWith('AAAAABBBBB', true));
  });

  it('counts a lock-out down with Verify off', async () => {
    mount(vi.fn().mockResolvedValue({ kind: 'locked', seconds: 90 }));
    paste('000000');
    expect(await screen.findByText(/Try again in 2 minutes/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Verify' }).disabled).toBe(true);
  });

  it('closes on Cancel', () => {
    const onCancel = mount(vi.fn());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('writes the wait as a clock', () => {
    expect(stepUpClockOf(90)).toBe('1:30');
    expect(stepUpClockOf(3725)).toBe('1:02:05');
  });
});
