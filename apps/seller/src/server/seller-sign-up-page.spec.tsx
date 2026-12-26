// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

// The panel's sign-up page follows the Market's switch (seller sign-up journey PR 0.4): the form
// with the API's own rules while open, a message while closed or while the switch cannot be read.

const { serverGet } = vi.hoisted(() => ({ serverGet: vi.fn() }));
vi.mock('./server-fetch.ts', () => ({ serverGet }));
const { callApi, refresh } = vi.hoisted(() => ({ callApi: vi.fn(), refresh: vi.fn() }));
vi.mock('../api/client.ts', () => ({ callApi }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const { default: en } = await import('../../messages/en.json');
  return {
    getTranslations: (namespace: never) =>
      Promise.resolve(createTranslator({ locale: 'en-AU', messages: en, namespace })),
  };
});
vi.mock('../auth/auth-frame.tsx', () => ({
  AuthFrame: ({ title, children }: { title: string; children: React.ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

import SignUpPage, { generateMetadata } from '../../app/(auth)/sign-up/page.tsx';

const show = async () =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {await SignUpPage()}
    </NextIntlClientProvider>,
  );
const password = { minLength: 16, maxLength: 100 };

afterEach(cleanup);

describe('the seller panel sign-up page', () => {
  it('asks for the name and email only while sign-up is open', async () => {
    serverGet.mockResolvedValue({ kind: 'ok', body: { open: true, password } });
    await show();
    expect(screen.getByRole('button', { name: 'Create my seller account' })).toBeTruthy();
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(document.querySelector('form')?.method).toBe('post');
    expect(serverGet).toHaveBeenCalledWith('identity/seller/sign-up', { anonymous: true });
  });

  it('puts the message in place of the form when sign-up closed before the send', async () => {
    serverGet.mockResolvedValue({ kind: 'ok', body: { open: true, password } });
    callApi.mockResolvedValue({
      ok: false,
      failure: { status: 403, code: 'seller-sign-up.closed' },
    });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Create my seller account' }));
    await waitFor(() => expect(screen.queryByLabelText('Email')).toBeNull());
    expect(document.activeElement?.textContent).toContain('until we open again');
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/sign-in');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['closed', { kind: 'ok', body: { open: false, password } }],
    ['unreadable', { kind: 'unavailable' }],
    ['not understood', { kind: 'ok', body: {} }],
  ])('shows a message and the way to sign in when the switch is %s', async (_case, answer) => {
    serverGet.mockResolvedValue(answer);
    await show();
    expect(
      screen.getByRole('heading', { name: "We're not taking new sellers right now" }),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Email')).toBeNull();
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/sign-in');
    expect(await generateMetadata()).toEqual({ title: 'Seller sign-up is closed – Mondapac' });
  });
});
