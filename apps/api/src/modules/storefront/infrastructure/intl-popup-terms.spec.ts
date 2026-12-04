import { Temporal, money } from '@mondapac/shared-kernel';
import type { PopupOfferFacts } from '../application/ports/popup-offers';
import { rewardText, termsLine } from './intl-popup-terms';

const LOCALE = 'en-AU';

const base: PopupOfferFacts = {
  reward: { kind: 'fixed', amount: money(1000n, 'AUD') },
  cap: null,
  minSpend: money(3500n, 'AUD'),
  endsAt: Temporal.Instant.from('2026-12-31T14:00:00Z'),
  audience: 'first-order',
  returningMinDays: null,
  oncePerCustomer: true,
  limitedAreas: false,
  limitedItems: false,
  timeZone: 'Australia/Brisbane',
  live: true,
};

describe('the terms line of an offer', () => {
  it('writes the first-order terms with the real last day in the Market zone', () => {
    // Midnight 1 Jan in Brisbane (UTC+10) ends 31 Dec.
    expect(termsLine(LOCALE, base)).toBe('First order only · Min. spend $35 · Ends 31 Dec 2026.');
    expect(rewardText(LOCALE, base)).toBe('$10 off');
  });

  it('writes the returning-customer terms and the limits', () => {
    const text = termsLine(LOCALE, {
      ...base,
      audience: 'returning',
      returningMinDays: 60,
      cap: money(2000n, 'AUD'),
      limitedAreas: true,
      limitedItems: true,
      reward: { kind: 'percent', bps: 1500 },
    });
    expect(text).toBe(
      'For customers with no order in 60 days · Min. spend $35 · Up to $20 off · Selected products only · Selected delivery areas only · One per customer · Ends 31 Dec 2026.',
    );
    expect(rewardText(LOCALE, { ...base, reward: { kind: 'percent', bps: 1500 } })).toBe('15% off');
    expect(rewardText(LOCALE, { ...base, reward: { kind: 'percent', bps: 750 } })).toBe('7.5% off');
  });

  it('never leaves the line empty', () => {
    expect(
      termsLine(LOCALE, {
        ...base,
        audience: 'everyone',
        minSpend: null,
        endsAt: null,
        oncePerCustomer: false,
      }),
    ).toBe('Full terms apply.');
  });

  it('keeps cents when the amount has them, and works for another currency', () => {
    expect(termsLine(LOCALE, { ...base, minSpend: money(3550n, 'AUD'), endsAt: null })).toContain(
      '$35.50',
    );
    expect(
      rewardText(LOCALE, { ...base, reward: { kind: 'fixed', amount: money(500n, 'NZD') } }),
    ).toMatch(/\$5 off/u);
  });
});
