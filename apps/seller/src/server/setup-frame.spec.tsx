// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

// The setup pages do not use the panel's shell, so their frame has to bring what the shell gives
// every other page: help, the account menu, messages, step-up and the way back.

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/account-setup/store',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next-intl/server', () => ({
  getTranslations: (namespace?: 'toast') =>
    Promise.resolve(
      createTranslator({ locale: 'en', messages, ...(namespace ? { namespace } : {}) }),
    ),
}));
vi.mock('./account-menu.ts', () => ({
  accountMenuOf: () =>
    Promise.resolve({
      name: 'Jo Field',
      email: 'jo@example.com',
      theme: 'system',
      language: null,
      security: true,
      csrfToken: 't',
    }),
}));
vi.mock('../i18n/kit-words.tsx', () => ({
  PanelKitWords: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('../step-up/step-up.tsx', () => ({
  StepUpProvider: ({ children }: { children: ReactNode }) => (
    <div data-testid="step-up">{children}</div>
  ),
}));

import type { SellerSession } from './session.ts';
import { SetupFrame } from './setup-frame.tsx';
import { SetupUnavailable } from './setup-unavailable.tsx';

const session = { csrfToken: 't' } as SellerSession;
const show = (node: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );
const BACK = 'Back to your seller account';

afterEach(cleanup);

describe('the frame of the setup pages', () => {
  it('brings help, the account menu, messages, step-up and the way back', async () => {
    show(await SetupFrame({ session, children: <p>the form</p> }));
    expect(screen.getByRole('main').textContent).toBe('the form');
    expect(screen.getByTestId('step-up').textContent).toBe('the form');
    expect(screen.getByRole('button', { name: /Help/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Jo Field|account/i })).toBeTruthy();
    expect(screen.getByRole('region', { name: messages.toast.region })).toBeTruthy();
    expect(screen.getByRole('link', { name: BACK }).getAttribute('href')).toBe('/account-setup');
  });

  it('has no way back while the account itself is being made', async () => {
    show(await SetupFrame({ session, back: false, children: <p>wait</p> }));
    expect(screen.queryByRole('link', { name: BACK })).toBeNull();
  });

  it('keeps the page and a way back when the file could not be read', async () => {
    show(await SetupUnavailable({}));
    expect(screen.getByRole('main')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Set up your store');
    expect(screen.getByText("We couldn't load this page. Try again in a moment.")).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back' }).getAttribute('href')).toBe('/account-setup');
  });
});
