// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { refresh: vi.fn(), push: vi.fn(), replace: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { AllowReapplyAction } from './allow-reapply-action.tsx';
import { expectNoToast, expectToast } from '../../test/toast-spy.ts';

const call = vi.mocked(callApi);
const SELLER = '0190a000-0000-7000-8000-0000000000a1';
const NOTE = 'Note for other admins';

const dialog = () => within(screen.getByRole('dialog'));
function openDialog() {
  const view = render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <h1>Cedar Lane</h1>
      <AllowReapplyAction sellerId={SELLER} csrfToken="csrf" />
    </NextIntlClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Allow one more application' }));
  return view;
}
function confirmWith(reason: string) {
  fireEvent.change(dialog().getByLabelText(NOTE), { target: { value: reason } });
  fireEvent.click(dialog().getByRole('button', { name: 'Allow' }));
}

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('AllowReapplyAction (sellers ux F18 step 6)', () => {
  it('asks first, then sends the trimmed note and reads the page again', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    openDialog();
    expect(call).not.toHaveBeenCalled();
    expect(dialog().getByText('The owner can submit again and is emailed.')).toBeTruthy();
    expect(document.activeElement?.textContent).toBe('Cancel');
    confirmWith('  Phoned with the new licence.  ');
    await waitFor(() => expect(router.refresh).toHaveBeenCalledOnce());
    expect(call).toHaveBeenCalledWith(
      'POST',
      `identity/admin/sellers/${SELLER}/allow-reapply`,
      { reason: 'Phoned with the new licence.' },
      'csrf',
    );
    await expectToast('The seller can apply once more. The owner is emailed.');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('moves the focus to the title when the button leaves the page after success', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    const view = openDialog();
    confirmWith('A note');
    await waitFor(() => expect(router.refresh).toHaveBeenCalledOnce());
    screen.getByRole('button', { name: 'Allow one more application' }).focus();
    view.rerender(<h1>Cedar Lane</h1>);
    // The title of the page stays mounted there; here the new one takes its place.
    expect(document.activeElement?.tagName).toBe('H1');
  });

  it('sends nothing for an empty note and marks the field', async () => {
    openDialog();
    confirmWith('   ');
    expect(await dialog().findByText('Say why this seller may apply once more.')).toBeTruthy();
    expect(dialog().getByLabelText(NOTE).getAttribute('aria-invalid')).toBe('true');
    expect(call).not.toHaveBeenCalled();
  });

  it.each([
    [
      { status: 409, code: 'seller-access.wrong-state' },
      /can already apply again, or its status changed/,
      true,
    ],
    [{ status: 403, code: 'access.denied' }, /Your role can't allow one more application/, false],
    [{ status: 503, code: 'access.unavailable' }, /could not be sent/, false],
    [
      {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'reason', code: 'characters' }] },
      },
      /Write a note of 1 to 2000 characters/,
      false,
    ],
  ])('says why %o was refused and keeps the note', async (failure, text, locked) => {
    call.mockResolvedValue({ ok: false, failure });
    openDialog();
    confirmWith('A note');
    expect(await dialog().findByText(text)).toBeTruthy();
    expect(dialog().getByLabelText<HTMLTextAreaElement>(NOTE).value).toBe('A note');
    expect(dialog().getByRole('button', { name: 'Allow' }).hasAttribute('disabled')).toBe(locked);
    expect(router.refresh).not.toHaveBeenCalled();
    expectNoToast();
  });
});
