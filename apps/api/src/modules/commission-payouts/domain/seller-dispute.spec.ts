import { Temporal } from '@mondapac/shared-kernel';
import {
  SELLER_DISPUTE_REASONS,
  sellerDeadlinePassedBefore,
  sellerDisputeDeadline,
  sellerDisputeReasonOf,
} from './seller-dispute';

const at = (iso: string) => Temporal.Instant.from(iso);

describe('the reason category a seller sees', () => {
  it.each([
    ['product_not_received', 'not-received'],
    ['product_unacceptable', 'not-as-described'],
    ['fraudulent', 'payment-not-recognised'],
    ['unrecognized', 'payment-not-recognised'],
    ['credit_not_processed', 'refund-not-received'],
    ['duplicate', 'charged-twice'],
  ])('%s is %s', (code, category) => {
    expect(sellerDisputeReasonOf(code)).toBe(category);
    expect(SELLER_DISPUTE_REASONS).toContain(category);
  });

  it.each([
    'other',
    'general',
    'subscription_canceled',
    'bank_cannot_process',
    'a_code_of_next_year',
    'constructor',
    '',
  ])('"%s" is Other, not a guess', (code) => {
    expect(sellerDisputeReasonOf(code)).toBe('other');
  });
});

describe("the seller's own deadline", () => {
  it('is the end of a day in the zone of the seller, the lead days before the bank', () => {
    const bank = at('2026-10-21T10:00:00Z');
    expect(
      sellerDisputeDeadline(bank, { leadDays: 3, zone: 'Australia/Brisbane' }).toString(),
    ).toBe('2026-10-18T13:59:59Z');
    expect(sellerDisputeDeadline(bank, { leadDays: 2, zone: 'Asia/Tokyo' }).toString()).toBe(
      '2026-10-19T14:59:59Z',
    );
    expect(sellerDisputeDeadline(bank, { leadDays: 3, zone: 'UTC' }).toString()).toBe(
      '2026-10-18T23:59:59Z',
    );
  });

  it("takes the bank's day in the zone of the seller, not in UTC", () => {
    // 15:00Z is already 22 October in Brisbane.
    expect(
      sellerDisputeDeadline(at('2026-10-21T15:00:00Z'), {
        leadDays: 3,
        zone: 'Australia/Brisbane',
      }).toString(),
    ).toBe('2026-10-19T13:59:59Z');
  });

  const ZONES = ['Australia/Brisbane', 'Australia/Sydney', 'Asia/Tokyo', 'America/New_York', 'UTC'];
  const DATES = [
    '2026-10-04T13:59:59Z',
    '2026-10-04T14:00:00Z',
    '2026-10-05T00:00:00Z',
    '2026-11-02T04:59:59Z',
    '2027-03-15T04:00:00Z',
  ].map(at);

  it.each(ZONES)("is before the bank's date and hides its time of day in %s", (zone) => {
    for (const bank of DATES)
      for (const leadDays of [1, 3, 14]) {
        const own = sellerDisputeDeadline(bank, { leadDays, zone });
        expect(Temporal.Instant.compare(own, bank)).toBe(-1);
        expect(own.toZonedDateTimeISO(zone).toPlainTime().toString()).toBe('23:59:59');
      }
  });

  it.each(ZONES)('has passed exactly for the dates before the cut-off in %s', (zone) => {
    const rule = { leadDays: 3, zone };
    for (const bank of DATES) {
      const own = sellerDisputeDeadline(bank, rule);
      const passed = (now: Temporal.Instant) =>
        Temporal.Instant.compare(bank, sellerDeadlinePassedBefore(now, rule)) < 0;
      expect(passed(own)).toBe(false);
      expect(passed(own.add({ seconds: 1 }))).toBe(true);
    }
  });
});
