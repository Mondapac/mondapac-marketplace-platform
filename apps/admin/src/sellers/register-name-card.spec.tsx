// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { refresh: vi.fn(), push: vi.fn(), replace: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { RegisterNameCard, removeNameErrorOf } from './register-name-card.tsx';
import { expectToast } from '../../test/toast-spy.ts';

const call = vi.mocked(callApi);
const SELLER = '0190a000-0000-7000-8000-0000000000a1';
const DELETE = 'Delete the registered name';
const NAME = 'RAHIMI FOODS PTY LTD';
const mount = (waiting = false, name: string | null = null) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <RegisterNameCard sellerId={SELLER} csrfToken="csrf" waiting={waiting} name={name} />
    </NextIntlClientProvider>,
  );
const ask = () => {
  fireEvent.click(screen.getByRole('button', { name: DELETE }));
  return within(screen.getByRole('dialog'));
};

describe('deleting the name that came from the register', () => {
  beforeEach(() => {
    call.mockReset();
    router.refresh.mockReset();
    // jsdom has no modal dialog: open and close the element by its attribute.
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
  });
  afterEach(cleanup);

  it('asks first, says what happens to a waiting application, and sends one empty request', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { submissionWithdrawn: true } });
    mount(true);
    const dialog = ask();
    expect(dialog.getByText(/goes back to the seller/)).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: DELETE }));
    await waitFor(() => expect(router.refresh).toHaveBeenCalledOnce());
    expect(call.mock.calls).toEqual([
      ['POST', `sellers/admin/${SELLER}/register-name/remove`, {}, 'csrf'],
    ]);
    await expectToast(/the application went back to the seller/);
  });

  it('names the name and has it typed, when the page knows it', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { submissionWithdrawn: false } });
    mount(false, NAME);
    const dialog = ask();
    expect(
      dialog.getByRole('heading', { name: `Delete the registered name “${NAME}”?` }),
    ).toBeTruthy();
    expect(dialog.getByRole<HTMLButtonElement>('button', { name: DELETE }).disabled).toBe(true);
    fireEvent.change(dialog.getByLabelText('Type the name to confirm'), {
      target: { value: NAME },
    });
    fireEvent.click(dialog.getByRole('button', { name: DELETE }));
    await waitFor(() => expect(call).toHaveBeenCalledOnce());
  });

  it('does nothing on Cancel, and says nothing of an application when none waits', () => {
    mount();
    const dialog = ask();
    expect(dialog.queryByText(/goes back to the seller/)).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(call).not.toHaveBeenCalled();
  });

  it('keeps the question open with the reason of a refusal', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'file.decision-in-progress' },
    });
    mount();
    const dialog = ask();
    fireEvent.click(dialog.getByRole('button', { name: DELETE }));
    expect(await dialog.findByText(/is being settled/)).toBeTruthy();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('has a text for every refusal it names', () => {
    const texts = messages.sellers['register-name'].error as Record<string, string>;
    for (const code of [
      'review.no-register-name',
      'file.decision-in-progress',
      'conflict.stale',
      'file.not-found',
      'access.denied',
      'request.csrf',
    ]) {
      expect(texts[removeNameErrorOf({ status: 409, code })]).toBeTruthy();
    }
    expect(removeNameErrorOf({ status: 503, code: 'x' })).toBe('unavailable');
    expect(removeNameErrorOf({ status: 500, code: 'x' })).toBe('unknown');
  });
});
