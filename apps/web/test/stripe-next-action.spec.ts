import { describe, expect, it } from 'vitest';
import { nextActionAnswer } from '../src/checkout/stripe-card';

describe("the bank's check after Pay (Stripe handleNextAction)", () => {
  it('is paid once the card holds the money', () => {
    expect(nextActionAnswer({ paymentIntent: { status: 'requires_capture' } })).toBe('ok');
  });

  it('is declined when the buyer fails 3D Secure', () => {
    expect(
      nextActionAnswer({
        error: { type: 'invalid_request_error', code: 'payment_intent_authentication_failure' },
      }),
    ).toBe('declined');
  });

  it('is declined when the bank refuses the card', () => {
    expect(nextActionAnswer({ error: { type: 'card_error', code: 'card_declined' } })).toBe(
      'declined',
    );
    expect(nextActionAnswer({ paymentIntent: { status: 'requires_payment_method' } })).toBe(
      'declined',
    );
  });

  it('is a failure for anything else, never paid', () => {
    expect(nextActionAnswer({ error: { type: 'api_connection_error' } })).toBe('failed');
    expect(nextActionAnswer({ paymentIntent: { status: 'succeeded' } })).toBe('failed');
    expect(nextActionAnswer({})).toBe('failed');
  });
});
