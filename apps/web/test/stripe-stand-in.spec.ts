import { afterEach, describe, expect, it, vi } from 'vitest';
import { cardScript, STAND_IN_ORIGIN, STRIPE_JS } from '../src/checkout/stripe-stand-in.ts';
import { storefrontCsp } from '../src/security/storefront-csp.ts';

const STAND_IN_KEY = 'pk_test_LOCALSTANDIN0000';

describe('the local Stripe stand-in on the buyer site', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('draws the card fields only in development, and only for its own key', () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(cardScript(STAND_IN_KEY)).toBe(`${STAND_IN_ORIGIN}/card-fields.js`);
    expect(cardScript('pk_test_51abcdefgh')).toBe(STRIPE_JS);
    vi.stubEnv('NODE_ENV', 'production');
    expect(cardScript(STAND_IN_KEY)).toBe(STRIPE_JS);
  });

  it('is named by the policy of a page in development only', () => {
    expect(storefrontCsp('n', true, null)).toContain(` ws: ${STAND_IN_ORIGIN};`);
    expect(storefrontCsp('n', false, null)).not.toContain('127.0.0.1');
  });
});
