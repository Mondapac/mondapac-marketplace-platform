// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const guarded = vi.hoisted(() => vi.fn());
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../step-up/step-up.tsx', () => ({
  useGuardedCall: () => guarded,
  isStepUpCancelled: (answer: { cancelled?: boolean }) => answer.cancelled === true,
}));

import { callApi } from '../api/client.ts';
import { SellerSignUpPanel } from './seller-sign-up-panel.tsx';
import { sellerSignUpAnswerOf } from './types.ts';

const call = vi.mocked(callApi);
const PATH = 'settings/admin/seller-sign-up';
const body = (value: string, version: number, reviewed = false) => ({
  settings: [
    { code: 'seller-sign-up', value, version, updatedAt: null, review: { reviewed, risk: 'high' } },
  ],
});
const mount = (value = 'off', version = 0, canManage = true, reviewed = false) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <SellerSignUpPanel
        initial={sellerSignUpAnswerOf(body(value, version, reviewed))!}
        canManage={canManage}
        csrfToken="csrf"
      />
    </NextIntlClientProvider>,
  );
const toggle = () => screen.getByRole('switch', { name: 'Accept new sellers' });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('sellerSignUpAnswerOf', () => {
  it('reads the switch, and nothing from an answer that does not name it', () => {
    expect(sellerSignUpAnswerOf(body('on', 2))).toEqual({
      open: true,
      version: 2,
      reviewed: false,
    });
    for (const bad of [null, {}, { settings: [] }, body('yes', 1)]) {
      expect(sellerSignUpAnswerOf(bad)).toBeNull();
    }
  });
});

describe('SellerSignUpPanel', () => {
  it('shows the state in force and is read-only without the manage key', () => {
    mount('off', 0, false);
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    expect(toggle().hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('You can view this setting but not change it.')).toBeTruthy();
  });

  it('opens sign-up through the two-step call, with the version it saw', async () => {
    guarded.mockResolvedValueOnce({ ok: true, status: 200, body: body('on', 1) });
    mount();
    fireEvent.click(toggle());
    expect(guarded).not.toHaveBeenCalled();
    save();
    await waitFor(() => expect(screen.getByText('Version 1')).toBeTruthy());
    expect(guarded).toHaveBeenCalledWith(
      'PUT',
      PATH,
      { changes: [{ code: 'seller-sign-up', value: 'on', expectedVersion: 0 }] },
      'csrf',
    );
    expect(toggle().getAttribute('aria-checked')).toBe('true');
  });

  it('keeps the draft when the code is cancelled or the save is refused', async () => {
    guarded.mockResolvedValueOnce({
      ok: false,
      cancelled: true,
      failure: { status: 403, code: 'x' },
    });
    mount();
    fireEvent.click(toggle());
    save();
    await waitFor(() => expect(guarded).toHaveBeenCalledTimes(1));
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    guarded.mockResolvedValueOnce({ ok: false, failure: { status: 403, code: 'access.denied' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save changes' })).toBeTruthy());
    save();
    expect(
      await screen.findByText("You don't have permission to change this setting."),
    ).toBeTruthy();
  });

  it('asks for a note where a change is reviewed', async () => {
    mount('off', 0, true, true);
    fireEvent.click(toggle());
    save();
    expect(await screen.findByText(/Write a note for the reviewers/)).toBeTruthy();
    expect(guarded).not.toHaveBeenCalled();
  });

  it('on a stale version reads what is saved now', async () => {
    guarded.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'settings.conflict' },
    });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: body('on', 2) });
    mount();
    fireEvent.click(toggle());
    save();
    await waitFor(() => expect(call).toHaveBeenCalledWith('GET', PATH));
  });
});
