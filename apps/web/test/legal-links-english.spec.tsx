// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { AuthForms } from '../src/account/auth-forms.tsx';
import { EmailCodeSignIn } from '../src/account/email-code-sign-in.tsx';
import { SocialSignIn } from '../src/account/social-sign-in.tsx';
import { CheckoutPage } from '../src/checkout/checkout-page.tsx';
import type { CodeStep } from '../src/account/use-email-code.ts';
import { SignUpFrame } from '../src/popup/sign-up-frame.tsx';
import { SellerSignUpCard } from '../src/sell/seller-sign-up-card.tsx';
import { StoreProvider, useStore } from '../src/shell/store-context.tsx';
import { SAMPLE_CART_SOURCE, SAMPLE_CHECKOUT } from '../src/storefront/sample-cart.ts';

// Wherever a buyer or a new seller agrees to a legal page, one sentence in their language says that
// the page is in English only (ADR-0068 decision 7). In English nothing is added.

vi.mock('../src/checkout/actions.ts', () => ({
  deliveryAreaFor: vi.fn(() => Promise.resolve({ kind: 'failed' })),
  deliveryOptionsFor: vi.fn(() => Promise.resolve({ kind: 'failed' })),
  payOrder: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/checkout',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

const LINE = messages['info-page']['english-only-links'];
const LEGAL = ['/terms', '/privacy', '/sell/terms'];

const show = async (node: ReactNode, locale: string) => {
  const item = SAMPLE_CART_SOURCE.items['whole-chicken']!;
  await act(async () => {
    render(
      <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
        <StoreProvider
          cartSource={SAMPLE_CART_SOURCE}
          initialCart={{ 'whole-chicken': { quantity: 4, unitPrice: item.price, limit: 12 } }}
        >
          {node}
        </StoreProvider>
      </NextIntlClientProvider>,
    );
    await Promise.resolve();
  });
};

/** The paragraphs that link to a legal page, as text. */
const consents = () => [
  ...new Set(
    [...document.querySelectorAll('a')]
      .filter((a) => LEGAL.includes(a.getAttribute('href') ?? ''))
      .map((a) => a.parentElement!),
  ),
];

function SignedIn() {
  const { setCustomer } = useStore();
  useLayoutEffect(() => setCustomer(SAMPLE_CHECKOUT.customer), [setCustomer]);
  return null;
}

const title = (text: string) => <h1>{text}</h1>;
const nothing = () => undefined;
const seller = (live: boolean) => (
  <SellerSignUpCard passwordMin={15} passwordMax={128} signInUrl="/x" sellerTermsLive={live} />
);

const popup = (step: CodeStep) => (
  <SignUpFrame
    view={{ headline: 'Join', benefits: [], position: 'center' } as never}
    step={step}
    email="a@b.example"
    problem={null}
    resend={{ wait: 0, state: 'idle', ready: false }}
    onClose={nothing}
    onEmail={nothing}
    onCode={nothing}
    onEdit={nothing}
    onChangeEmail={nothing}
    onResend={nothing}
    onUsePassword={nothing}
    onResetPassword={nothing}
    onCreate={nothing}
  />
);

/** Each place, how to reach it, and how many consents it shows (more than one: by screen width). */
const PLACES: readonly (readonly [string, ReactNode, (() => void) | null, number])[] = [
  [
    'create account',
    <AuthForms key="a" heading={title} onSignedIn={nothing} startMode="new" />,
    null,
    1,
  ],
  [
    'email code',
    <EmailCodeSignIn
      key="b"
      heading={title}
      onSignedIn={nothing}
      finishSignIn={() => Promise.resolve('ok')}
      onUsePassword={nothing}
      onResetPassword={nothing}
      onUnavailable={nothing}
    />,
    null,
    1,
  ],
  [
    'social sign-in',
    <SocialSignIn
      key="c"
      providers={['google']}
      start={() => Promise.resolve('cancelled')}
      onSignedIn={nothing}
      legal
    />,
    null,
    1,
  ],
  [
    'pay',
    <div key="d">
      <SignedIn />
      <CheckoutPage source={SAMPLE_CHECKOUT} />
    </div>,
    null,
    3,
  ],
  [
    'create account at checkout',
    <CheckoutPage key="e" source={SAMPLE_CHECKOUT} />,
    () => fireEvent.click(screen.getByRole('button', { name: 'Create account' })),
    1,
  ],
  ['seller sign-up', seller(false), null, 1],
  ['sign-up popup, email', popup('email'), null, 1],
  ['sign-up popup, welcome', popup('welcome'), null, 1],
];

describe('a consent that links to a legal page', () => {
  it.each(PLACES)('says the page is in English only: %s', async (_name, node, open, count) => {
    await show(node, 'fa-u-ca-gregory-nu-latn');
    if (open) act(open);
    const found = consents();
    expect(found).toHaveLength(count);
    for (const consent of found) expect(consent.textContent.split(LINE)).toHaveLength(2);
    cleanup();

    await show(node, 'en');
    if (open) act(open);
    expect(consents()).toHaveLength(count);
    expect(document.body.textContent).not.toContain(LINE);
  });

  it('says it once at seller sign-up, after the last of its two consents', async () => {
    await show(seller(true), 'ar');
    const found = consents();
    expect(found.map((consent) => consent.textContent.includes(LINE))).toEqual([false, true]);
  });
});
