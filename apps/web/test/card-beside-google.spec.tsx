// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from '../src/account/social-sign-in.tsx';
import { useStripeCard } from '../src/checkout/stripe-card.ts';
import { GOOGLE_SCRIPT_SRC, forgetGoogle } from '../src/one-tap/google-script.ts';

// The second layer of guest sign-up PR 4.1c: should a document that loaded Google's script ever show
// checkout, no card field is mounted in it and Stripe.js is not loaded.

const keys = { publishableKey: 'pk_test_x', paymentMethodConfiguration: 'pmc_x' };
function Card({ onState }: { readonly onState: (state: string, retry: () => void) => void }) {
  const card = useStripeCard(keys, { amount: 100, currency: 'AUD' }, 'en');
  onState(card.state, card.retry);
  return <div ref={card.target} />;
}
let state = '';
let retry = () => undefined as void;
const show = async () => {
  render(<Card onState={(now, again) => ([state, retry] = [now, again])} />);
  await act(() => Promise.resolve());
};
const stripeScripts = () => document.querySelectorAll('script[src*="js.stripe.com"]').length;
const googleScript = () => {
  const script = document.createElement('script');
  script.src = GOOGLE_SCRIPT_SRC;
  document.head.append(script);
};

beforeEach(() => {
  window.sessionStorage.clear();
  vi.spyOn(browser, 'reload').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  forgetGoogle();
  document.head.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('card fields beside Google’s script', () => {
  it('loads the page again once, then fails without a loop', async () => {
    googleScript();
    const factory = vi.fn();
    // Also when Stripe.js is there already.
    vi.stubGlobal('Stripe', factory);
    await show();
    expect(browser.reload).toHaveBeenCalledTimes(1);
    expect(state).toBe('loading');
    cleanup();
    await show();
    expect(state).toBe('failed');
    await act(async () => {
      retry();
      await Promise.resolve();
    });
    expect(state).toBe('failed');
    expect(browser.reload).toHaveBeenCalledTimes(1);
    expect(factory).not.toHaveBeenCalled();
    expect(stripeScripts()).toBe(0);
  });

  it('never loads again where that cannot be remembered', async () => {
    googleScript();
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new Error('blocked');
    });
    await show();
    expect(state).toBe('failed');
    expect(browser.reload).not.toHaveBeenCalled();
  });

  it('is as before in a clean document, and may load again another time', async () => {
    googleScript();
    await show();
    cleanup();
    document.head.replaceChildren();
    await show();
    expect(stripeScripts()).toBe(1);
    expect(browser.reload).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.length).toBe(0);
  });
});
