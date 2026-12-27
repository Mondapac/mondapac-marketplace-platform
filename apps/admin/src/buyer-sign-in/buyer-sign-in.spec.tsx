// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../step-up/step-up.tsx', async () => {
  const api = await import('../api/client.ts');
  return {
    useGuardedCall: () => api.callApi,
    isStepUpCancelled: (result: { ok: boolean; failure?: { code: string } }) =>
      !result.ok && result.failure?.code === 'step-up.cancelled',
  };
});

import { expectToast } from '../../test/toast-spy.ts';
import { callApi } from '../api/client.ts';
import { BuyerSignInPanel } from './buyer-sign-in-panel.tsx';
import { signInMethodsOf } from './types.ts';

// Settings › Buyer accounts › Buyer sign-in: which sign-in providers the buyer site offers.

const call = vi.mocked(callApi);
const CODE = 'buyer-sign-in-google';
const FACEBOOK = 'buyer-sign-in-facebook';
const answer = (value = 'on', ready: boolean | null = true, version = 0) => ({
  settings: [
    { code: CODE, value, version, updatedAt: null },
    { code: FACEBOOK, value: 'off', version: 0, updatedAt: null },
  ],
  methods: [
    { method: 'google', code: CODE, ready },
    { method: 'facebook', code: FACEBOOK, ready: true },
  ],
});
const mount = (body: unknown = answer(), canManage = true, canSeeConnections = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <BuyerSignInPanel
        initial={signInMethodsOf(body)!}
        canManage={canManage}
        canSeeConnections={canSeeConnections}
        csrfToken="csrf"
      />
    </NextIntlClientProvider>,
  );
const google = () => screen.getByRole<HTMLButtonElement>('switch', { name: 'Google' });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('signInMethodsOf', () => {
  it('reads each method with its switch, and leaves out one this page has no texts for', () => {
    const body = answer('off', null, 3);
    body.methods.push({ method: 'myspace', code: 'x', ready: true });
    expect(signInMethodsOf(body)).toEqual([
      { method: 'google', code: CODE, on: false, version: 3, ready: null },
      { method: 'facebook', code: FACEBOOK, on: false, version: 0, ready: true },
    ]);
  });

  it('refuses an answer without a readable switch for a method', () => {
    expect(signInMethodsOf({ settings: [], methods: answer().methods })).toBeNull();
    expect(signInMethodsOf({ settings: answer().settings, methods: [] })).toBeNull();
    expect(signInMethodsOf(answer('maybe'))).toBeNull();
    expect(signInMethodsOf(null)).toBeNull();
  });
});

describe('BuyerSignInPanel', () => {
  it('shows email always on without a switch, Google on and Facebook off with their setup', () => {
    mount();
    expect(screen.getByText('Always on')).toBeTruthy();
    expect(screen.getAllByRole('switch')).toHaveLength(2);
    expect(google().getAttribute('aria-checked')).toBe('true');
    const facebook = screen.getByRole('switch', { name: 'Facebook' });
    expect(facebook.getAttribute('aria-checked')).toBe('false');
    expect(screen.getAllByText('Ready')).toHaveLength(2);
  });

  it.each(['on', 'off'])('says why buyers cannot use a method that is not set up (%s)', (value) => {
    mount(answer(value, false));
    expect(screen.getByText('Not set up')).toBeTruthy();
    expect(
      screen.getByText(/the Google key or this market's redirect address is missing/),
    ).toBeTruthy();
  });

  it('leads to the keys of each method, for an admin who may see them', () => {
    mount(answer('on', false));
    const link = screen.getByRole('link', { name: 'Open Connections: Google' });
    expect(link.getAttribute('href')).toBe('/settings/connections/google-sign-in');
    expect(
      screen.getByRole('link', { name: 'Open Connections: Facebook' }).getAttribute('href'),
    ).toBe('/settings/connections/facebook-sign-in');
    cleanup();
    mount(answer('on', false), true, false);
    expect(screen.queryByRole('link', { name: /Open Connections/ })).toBeNull();
  });

  it('says when the setup could not be checked', () => {
    mount(answer('on', null));
    expect(screen.getByText('Setup not known')).toBeTruthy();
    expect(screen.getByText(/We couldn't check the setup/)).toBeTruthy();
  });

  it('switches Google off and saves it with the version seen', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { settings: [{ code: CODE, value: 'off', version: 3, updatedAt: null }] },
    });
    mount(answer('on', true, 2));
    fireEvent.click(google());
    save();
    await expectToast('Buyer sign-in settings saved.', 'success');
    expect(call).toHaveBeenCalledWith(
      'PUT',
      'settings/admin/sign-in-methods',
      { changes: [{ code: CODE, value: 'off', expectedVersion: 2 }] },
      'csrf',
    );
    expect(google().getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });

  it('keeps the change and says why when the save is refused', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 403, code: 'access.denied', fields: [] },
    } as never);
    mount();
    fireEvent.click(google());
    save();
    await waitFor(() =>
      expect(screen.getByText("You don't have permission to change these settings.")).toBeTruthy(),
    );
    expect(google().getAttribute('aria-checked')).toBe('false');
  });

  it('is view-only without the manage key', () => {
    mount(answer(), false);
    expect(google().disabled).toBe(true);
    expect(screen.getByText('You can see these settings but not change them.')).toBeTruthy();
  });
});
