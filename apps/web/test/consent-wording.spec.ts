import { describe, expect, it } from 'vitest';
import messages from '../messages/en.json';
import { EMAIL_KINDS_WORDING } from '../src/account/customer-api.ts';
import { PUSH_WORDING } from '../src/push/push-api.ts';

// The words a buyer agrees to are part of the proof of consent: each recorded change names their
// version (`CONSENT_WORDINGS` in apps/api/src/modules/legal/domain/marketing-consent.ts). When a
// test here fails, the words changed. If their meaning did, add a new version there and send it
// from the page; if only the style did, update the words here.

const settings = messages.account.settings;

describe('the words of the marketing consent, by version', () => {
  it('sign-up-1: the box of the Welcome step covers offers and news', () => {
    expect(messages.account.auth.code.welcome.marketing).toBe(
      'Email me offers and news. You can stop at any time.',
    );
  });

  it('settings-1: the one switch in Settings covers every kind', () => {
    expect([settings['email-offers'], settings['email-marketing-body']]).toEqual([
      'Offers and news',
      'Offers, cart reminders and invitations to review what you bought. You can stop at any time.',
    ]);
  });

  it('kinds-1: a switch per kind', () => {
    expect(EMAIL_KINDS_WORDING).toBe('kinds-1');
    expect(settings['email-kinds']).toEqual({
      offers: 'Offers and coupons',
      'offers-body': 'Discounts, special days and coupons that are about to end.',
      news: 'News',
      'news-body': 'New stores, new products and food ideas.',
      'cart-reminders': 'Cart reminders',
      'cart-reminders-body': 'A reminder when you leave something in your cart.',
      'review-requests': 'Review invitations',
      'review-requests-body': 'An invitation to review what you bought.',
      none: 'Turn off all marketing emails',
    });
  });

  it('phone-1: the switch for notifications on this device', () => {
    expect(PUSH_WORDING).toBe('phone-1');
    // The numbers are the law and tax rule in force (ADR-0076), which keeps its own dated history.
    const { title, offers, body, 'body-plain': plain } = settings.phone;
    expect([title, offers, body, plain]).toEqual([
      'Notifications on this device',
      'Offers and news',
      'Get our offers, coupons and news on this phone or computer, even when the site is closed. We send at most {count, plural, one {# marketing message} other {# marketing messages}} in {days, plural, one {# day} other {# days}}, emails included, and none from {from} to {until} ({zone} time). Turn it off here at any time.',
      'Get our offers, coupons and news on this phone or computer, even when the site is closed. Turn it off here at any time.',
    ]);
  });
});
