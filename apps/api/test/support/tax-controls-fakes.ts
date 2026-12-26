import type { Id } from '@mondapac/shared-kernel';
import type { TaxSecondAdminRule } from '../../src/modules/settings';

/**
 * The tax controls of `settings` (tax section PR 1.1) as the modules that own a sensitive tax change
 * read them: one admin is enough and a new difference gets 14 days, until a test says otherwise.
 */
export class FakeTaxControls {
  days = 14;
  answer: TaxSecondAdminRule = { required: false, admins: [] };

  require(...admins: readonly Id<'Account'>[]): void {
    this.answer = { required: true, admins };
  }

  differenceDays(): Promise<number> {
    return Promise.resolve(this.days);
  }

  secondAdmin(): Promise<TaxSecondAdminRule> {
    return Promise.resolve(this.answer);
  }

  rule(): Promise<TaxSecondAdminRule> {
    return Promise.resolve(this.answer);
  }
}
