import type { PlatformDiscountTaxRule } from '../application/ports/platform-discount-tax-rule';

/**
 * The tax adviser's answer of 26 Dec 2026 for every Market, until the dated rules of `settings` hold it
 * (docs/modules/ordering/notes.md, "The tax of a discounted line"). A Market gives no such discount
 * before its own adviser's answer opens the topic `platform-discounts`.
 */
export class AdviserPlatformDiscountTaxRule implements PlatformDiscountTaxRule {
  inForce(): ReturnType<PlatformDiscountTaxRule['inForce']> {
    return Promise.resolve('does-not-reduce');
  }
}
