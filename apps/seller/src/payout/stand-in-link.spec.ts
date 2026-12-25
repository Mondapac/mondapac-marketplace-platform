import { afterEach, describe, expect, it, vi } from 'vitest';
import { payoutLinkTarget } from './stand-in-link.ts';

describe('payoutLinkTarget', () => {
  afterEach(() => vi.unstubAllEnvs());

  it("opens the stand-in's page in development only, and Stripe's address as it is", () => {
    const standIn = 'https://connect.stripe.com/stand-in/abc';
    const stripe = 'https://connect.stripe.com/setup/e/abc';
    vi.stubEnv('NODE_ENV', 'development');
    expect(payoutLinkTarget(standIn)).toBe('http://127.0.0.1:4010/connect/abc');
    expect(payoutLinkTarget(stripe)).toBe(stripe);
    vi.stubEnv('NODE_ENV', 'production');
    expect(payoutLinkTarget(standIn)).toBe(standIn);
  });
});
