// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as StepUp from '../step-up/step-up.tsx';
import messages from '../../messages/en.json';

const guarded = vi.fn();
vi.mock('../step-up/step-up.tsx', async (original) => ({
  ...(await original<typeof StepUp>()),
  useGuardedCall: () => guarded,
}));

import { STEP_UP_CANCELLED } from '../step-up/step-up.tsx';
import { LINK_SECONDS, OpenPanelAction } from './open-panel-action.tsx';

const SELLER = '0190a000-0000-7000-8000-0000000000a1';
const URL = 'https://seller.example.test/support-session#mh1_secret';
const failure = (code: string, status = 409) => ({ ok: false, failure: { status, code } });

beforeEach(() => {
  vi.useFakeTimers();
  guarded.mockReset();
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <OpenPanelAction sellerId={SELLER} storeName="Cedar Lane" csrfToken="csrf" />
    </NextIntlClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open seller panel' }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const pick = () => fireEvent.click(screen.getByLabelText('To check a fault'));
const send = () =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await Promise.resolve();
  });

describe('OpenPanelAction', () => {
  it('says that it is view only and recorded, and needs a reason', async () => {
    expect(screen.getByText(/you cannot change anything/).textContent).toContain('audit log');
    await send();
    const first = screen.getAllByRole('radio')[0]!;
    expect(document.activeElement).toBe(first);
    expect(first.getAttribute('aria-describedby')).toBe(screen.getByText('Choose a reason.').id);
    expect(guarded).not.toHaveBeenCalled();
    pick();
    expect(screen.queryByText('Choose a reason.')).toBeNull();
  });

  it('asks with a code for this seller, then gives a button for a new tab', async () => {
    guarded.mockResolvedValue({ ok: true, body: { url: URL } });
    pick();
    await send();
    expect(guarded).toHaveBeenCalledWith(
      'POST',
      `identity/admin/sellers/${SELLER}/panel`,
      { reason: 'fault-check' },
      'csrf',
      { actionKey: 'identity.seller-panel.open', subject: SELLER },
    );
    const link = screen.getByRole('link', { name: 'Open in a new tab' });
    expect(link.getAttribute('href')).toBe(URL);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(document.activeElement).toBe(link);
    // The secret is in the address of the button only.
    expect(document.body.textContent).not.toContain('mh1_');
  });

  it('takes the button away before the address stops working', async () => {
    guarded.mockResolvedValue({ ok: true, body: { url: URL } });
    pick();
    await send();
    void act(() => vi.advanceTimersByTime(LINK_SECONDS * 1000));
    expect(screen.queryByRole('link', { name: 'Open in a new tab' })).toBeNull();
    expect(screen.getByText(/The minute has passed/)).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Continue' }));
  });

  it.each([
    ['seller-panel.not-approved', /Only the panel of an approved seller/],
    ['seller-panel.no-owner', /no active owner account/],
    ['seller-panel.too-many', /too many seller panels/],
    ['access.denied', /do not have permission/],
    ['access.unavailable', /could not be opened/],
  ])('words the refusal %s', async (code, text) => {
    guarded.mockResolvedValue(failure(code));
    pick();
    await send();
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('stays as it was when the code dialog is closed', async () => {
    guarded.mockResolvedValue(failure(STEP_UP_CANCELLED, 0));
    pick();
    await send();
    expect(screen.getByLabelText<HTMLInputElement>('To check a fault').checked).toBe(true);
    expect(screen.queryByRole('link', { name: 'Open in a new tab' })).toBeNull();
  });
});
