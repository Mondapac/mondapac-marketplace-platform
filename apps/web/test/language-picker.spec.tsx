// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';

const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: nav.refresh }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
const old = vi.hoisted(() => ({ held: false }));
vi.mock('@mondapac/ui/safe-refresh', async (original) => ({
  ...(await original<object>()),
  isRefreshHeld: () => old.held,
}));
vi.mock('../src/account/customer-api.ts', async (original) => ({
  ...(await original<object>()),
  saveLanguage: vi.fn(),
}));
vi.mock('../src/i18n/language-choice.ts', async (original) => ({
  ...(await original<object>()),
  saveLanguageChoice: vi.fn(),
}));

import { saveLanguage } from '../src/account/customer-api.ts';
import { saveLanguageChoice } from '../src/i18n/language-choice.ts';
import { Header } from '../src/shell/header.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { SAMPLE_CART_SOURCE } from '../src/storefront/sample-cart.ts';
import { loadAccount } from '../src/storefront/source.ts';

const save = vi.mocked(saveLanguage);
const keep = vi.mocked(saveLanguageChoice);
const { customer } = await loadAccount();
const ALL = ['en', 'fa', 'ar', 'zh', 'fil'];
const tree = (locale = 'en', languages: readonly string[] = ALL, signedIn = false) => (
  <NextIntlClientProvider
    locale={`${locale}-u-ca-gregory-nu-latn`}
    messages={messages}
    timeZone="UTC"
  >
    <StoreProvider
      cartSource={SAMPLE_CART_SOURCE}
      initialCart={{}}
      initialCustomer={signedIn ? customer : null}
    >
      <Header delivery={{ label: 'Brisbane 4000' }} languages={languages} />
    </StoreProvider>
  </NextIntlClientProvider>
);
const button = (name = /^Site language:/u) => screen.getByRole('button', { name });
const list = () => screen.getByRole('dialog', { name: 'Site language' });
const row = (name: RegExp) => within(list()).getByRole('button', { name });

beforeEach(() => {
  vi.clearAllMocks();
  old.held = false;
  keep.mockReturnValue(true);
  save.mockResolvedValue({ kind: 'ok', value: true });
});
afterEach(cleanup);

describe('the language picker of the header', () => {
  it('is not there, and leaves the header as it was, without languages', () => {
    const { container } = render(tree('en', []));
    expect(screen.queryByRole('button', { name: /^Site language/u })).toBeNull();
    expect(container.querySelector('.top-in')?.hasAttribute('data-lang')).toBe(false);
  });

  it('stands between Deliver to and Log in, named with the language of the page', () => {
    const { container } = render(tree('fa'));
    const names = [...container.querySelectorAll('.acts > button')].map((b) => b.className);
    expect(names).toEqual(['deliver', 'langbtn', 'login', 'cartpill']);
    expect(button().getAttribute('aria-label')).toBe('Site language: فارسی');
    expect(container.querySelector('.top-in')?.hasAttribute('data-lang')).toBe(true);
  });

  it('lists each language in its own script, with its English name beside it', () => {
    render(tree());
    fireEvent.click(button());
    expect(
      within(list())
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      'English',
      'فارسیPersian',
      'العربيةArabic',
      '简体中文Chinese (Simplified)',
      'Filipino',
    ]);
    expect(within(list()).getByText('简体中文').getAttribute('lang')).toBe('zh-Hans');
  });

  it('opens on the current language, and Esc, the scrim and Close give the focus back', () => {
    render(tree('ar'));
    const closers = [
      () => fireEvent.keyDown(document, { key: 'Escape' }),
      () => fireEvent.click(document.querySelector('.langscrim')!),
      () => fireEvent.click(within(list()).getByRole('button', { name: 'Close' })),
    ];
    for (const close of closers) {
      button().focus();
      fireEvent.click(button());
      expect(button().getAttribute('aria-expanded')).toBe('true');
      expect(document.activeElement).toBe(row(/Arabic/u));
      expect(row(/Arabic/u).getAttribute('aria-current')).toBe('true');
      close();
      expect(screen.queryByRole('dialog', { name: 'Site language' })).toBeNull();
      expect(document.activeElement).toBe(button());
    }
  });

  it('keeps a guest choice in the browser, reads the page again and closes in the new language', async () => {
    const view = render(tree());
    fireEvent.click(button());
    fireEvent.click(row(/Persian/u));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    expect(keep).toHaveBeenCalledWith('fa', 'en');
    expect(save).not.toHaveBeenCalled();
    view.rerender(tree('fa'));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Site language' })).toBeNull());
  });

  it('keeps the choice, with no failure, when an old tab could not read the page again', async () => {
    old.held = true;
    render(tree());
    fireEvent.click(button());
    fireEvent.click(row(/Persian/u));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Site language' })).toBeNull());
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(keep.mock.calls).toEqual([['fa', 'en']]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('saves a signed-in choice on the account, English as no choice, and marks the row busy', async () => {
    let done: (value: { kind: 'ok'; value: true }) => void = () => undefined;
    save.mockReturnValueOnce(new Promise((resolve) => (done = resolve)));
    render(tree('fa', ALL, true));
    fireEvent.click(button());
    fireEvent.click(row(/English/u));
    expect(save).toHaveBeenCalledWith(null);
    expect(row(/English/u).getAttribute('aria-busy')).toBe('true');
    // A second choice waits for the first.
    fireEvent.click(row(/Arabic/u));
    expect(save).toHaveBeenCalledTimes(1);
    await act(() => Promise.resolve(done({ kind: 'ok', value: true })));
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(keep).not.toHaveBeenCalled();
  });

  it('keeps the old language and says so when the choice cannot be saved', async () => {
    save.mockResolvedValueOnce({ kind: 'failed' });
    render(tree('en', ALL, true));
    fireEvent.click(button());
    fireEvent.click(row(/Persian/u));
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not save your language/u);
    expect(nav.refresh).not.toHaveBeenCalled();
    expect(row(/English/u).getAttribute('aria-current')).toBe('true');
    expect(row(/Persian/u).hasAttribute('aria-busy')).toBe(false);
  });

  it('says so when the browser keeps no cookies', async () => {
    keep.mockReturnValue(false);
    render(tree());
    fireEvent.click(button());
    fireEvent.click(row(/Persian/u));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it('says so when the page came back in another language than the chosen one', async () => {
    render(tree());
    fireEvent.click(button());
    fireEvent.click(row(/Persian/u));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    // The cookie goes back to what it was, so a later page does not change language by itself.
    expect(keep.mock.calls).toEqual([
      ['fa', 'en'],
      ['en', 'en'],
    ]);
  });

  it('treats an ended session as a guest', async () => {
    save.mockResolvedValueOnce({ kind: 'signed-out', code: 'auth.session' });
    render(tree('en', ALL, true));
    fireEvent.click(button());
    fireEvent.click(row(/Persian/u));
    await waitFor(() => expect(keep).toHaveBeenCalledWith('fa', 'en'));
  });

  it('choosing the current language only closes the list', () => {
    render(tree());
    fireEvent.click(button());
    fireEvent.click(row(/English/u));
    expect(screen.queryByRole('dialog', { name: 'Site language' })).toBeNull();
    expect(keep).not.toHaveBeenCalled();
  });
});
