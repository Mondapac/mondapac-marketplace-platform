import { err, ok, type CallContext } from '@mondapac/shared-kernel';
import type {
  RetentionPeriods,
  RetentionRule,
  RetentionValues,
} from '../../src/platform/retention/retention-periods';

/** The periods both test Markets start with, except where a Market file says otherwise. */
export const TEST_RETENTION: RetentionValues = {
  'tax-status-evidence': { retentionDays: 1827 },
  'seller-applications': { unfinishedMonths: 6, rejectedMonths: 12 },
  'area-waiting-list': { months: 12 },
  'email-mark': { days: 730 },
  'sign-in-records': { days: 90 },
  'unverified-accounts': { days: 7 },
  behaviour: { accountMonths: 12, guestDays: 30 },
  'diet-reports': { years: 2 },
  'accounting-packages': { years: 7 },
};

/** Law rules a test sets by hand: a null rule has no period, a held one deletes nothing. */
export class FakeRetentionPeriods implements RetentionPeriods {
  readonly held = new Set<RetentionRule>();
  /** The rules cannot be read. */
  down = false;
  /** Every read of what to delete, to see that each batch asks again. */
  readonly asked: RetentionRule[] = [];

  constructor(
    public values: { [R in RetentionRule]: RetentionValues[R] | null } = { ...TEST_RETENTION },
  ) {}

  toDeleteBy<R extends RetentionRule>(
    _context: CallContext,
    rule: R,
  ): Promise<RetentionValues[R] | null> {
    this.asked.push(rule);
    return Promise.resolve(this.down || this.held.has(rule) ? null : this.values[rule]);
  }

  mustKeep(_context: CallContext, rule: RetentionRule): Promise<boolean> {
    return Promise.resolve(this.down || this.held.has(rule));
  }

  inForce<R extends RetentionRule>(_context: CallContext, rule: R) {
    return Promise.resolve(
      this.down
        ? err({ code: 'access.unavailable' as const })
        : ok<RetentionValues[R] | null>(this.values[rule]),
    );
  }
}
