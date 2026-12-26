// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { refresh: vi.fn(), replace: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { SignInLanguage } from './sign-in-language.tsx';
import { UserMenu } from './user-menu.tsx';

const call = vi.mocked(callApi);
const LANGUAGES = ['en', 'fa'];

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  cleanup();
  document.cookie = 'mp-language=; max-age=0; path=/';
});

describe('admin account menu', () => {
  it('lists My profile, Signed-in devices, then Account security', () => {
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <UserMenu
          name="Ada"
          email="ada@example.test"
          theme="system"
          csrfToken="c"
          zone="Australia/Brisbane"
        />
      </NextIntlClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Account menu for Ada' }));
    const links = within(screen.getByRole('navigation', { name: 'Your account' }))
      .getAllByRole('link')
      .map((item) => [item.textContent, item.getAttribute('href')]);
    expect(links).toEqual([
      ['My profile', '/account/profile'],
      ['Signed-in devices', '/account/sessions'],
      ['Account security', '/account/security'],
    ]);
  });

  it('says which zone times are in, with a link to change it', () => {
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <UserMenu
          name="Ada"
          email="ada@example.test"
          theme="system"
          csrfToken="c"
          zone="Australia/Brisbane"
        />
      </NextIntlClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Account menu for Ada' }));
    expect(screen.getByText(/Times are in Australia\/Brisbane\./u)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Change' }).getAttribute('href')).toBe(
      '/account/profile',
    );
  });
});

const menu = (language: { languages: readonly string[]; value: string } | null) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <UserMenu
      name="Amina Rahman"
      email="amina@example.com"
      theme="system"
      language={language}
      csrfToken="csrf"
      zone="Australia/Brisbane"
    />
  </NextIntlClientProvider>
);
function open(language: { languages: readonly string[]; value: string } | null) {
  const { rerender } = render(menu(language));
  fireEvent.click(screen.getByRole('button', { name: 'Account menu for Amina Rahman' }));
  return (value: string) => rerender(menu({ languages: LANGUAGES, value }));
}
const choice = () => screen.queryByRole<HTMLSelectElement>('combobox', { name: 'Language' });

it('has no language row while there is one language', () => {
  open(null);
  expect(choice()).toBeNull();
});

it('saves the language with the time zone the account has now, then shows the page in it', async () => {
  call
    .mockResolvedValueOnce({ ok: true, status: 200, body: { timezone: 'Asia/Kuala_Lumpur' } })
    .mockResolvedValueOnce({ ok: true, status: 200, body: { changed: true } });
  const pageIn = open({ languages: LANGUAGES, value: 'en' });
  fireEvent.change(choice()!, { target: { value: 'fa' } });
  await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
  expect(call.mock.calls[1]).toEqual([
    'PUT',
    'identity/admin/profile/preferences',
    { timezone: 'Asia/Kuala_Lumpur', locale: 'fa' },
    'csrf',
  ]);
  expect(document.cookie).toBe('mp-language=fa');
  expect(choice()!.value).toBe('fa');
  pageIn('fa');
  expect(screen.getByText('The panel is now in فارسی.').getAttribute('role')).toBe('status');
  // Changed on the profile page since: the page's own answer wins over the old choice.
  pageIn('en');
  expect(choice()!.value).toBe('en');
});

it('goes back to the saved language when the choice could not be saved', async () => {
  call.mockResolvedValue({ ok: false, failure: { status: 503, code: 'access.unavailable' } });
  open({ languages: LANGUAGES, value: 'en' });
  fireEvent.change(choice()!, { target: { value: 'fa' } });
  expect((await screen.findByRole('alert')).textContent).toBe(
    "We couldn't save your language. Try again.",
  );
  expect(choice()!.value).toBe('en');
  expect(document.cookie).toBe('');
  expect(router.refresh).not.toHaveBeenCalled();
});

it('before sign-in the choice stays in this browser: a cookie and nothing to the API', () => {
  render(
    <SignInLanguage
      label="Language"
      now="This page is now in English."
      languages={LANGUAGES}
      value="en"
    />,
  );
  expect(screen.getByRole('status').textContent).toBe('');
  fireEvent.change(choice()!, { target: { value: 'fa' } });
  expect(document.cookie).toBe('mp-language=fa');
  expect(router.refresh).toHaveBeenCalledTimes(1);
  expect(call).not.toHaveBeenCalled();
});
