import type { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import type { CodeTryCounters } from '../contracts/code-tries';

/**
 * {@link CodeTryCounters} on the platform's shared counters, class `checkout-payment`: the class the
 * cart and Pay count a code in, so that adding codes to an account gives no second allowance.
 */
export class SubjectCodeTryCounters implements CodeTryCounters {
  constructor(private readonly counters: SubjectRateLimits) {}

  count(subject: string) {
    return this.counters.count('checkout-payment', subject);
  }

  giveBack(subject: string) {
    return this.counters.giveBack('checkout-payment', subject);
  }
}
