import { Temporal } from '@mondapac/shared-kernel';
import type { MoneyCheckNotRunReason } from '../contracts/payments-money-check.facade';
import type { MoneyCheckDependencies } from './money-check-dependencies';
import type { MovementPage, Silent } from './ports/stripe-money-reader';

/** Ends a check without an answer. */
export class CheckStopped extends Error {
  constructor(readonly reason: MoneyCheckNotRunReason) {
    super(reason);
    this.name = 'CheckStopped';
  }
}

/**
 * The calls to Stripe of one run: none after the deadline, a bounded number of single reads, and
 * none at all after Stripe was silent once (it is down, or it limits us, and the next run asks).
 */
export class StripeSession {
  private silence: MoneyCheckNotRunReason | null = null;
  private singleReads = 0;

  constructor(
    private readonly deps: MoneyCheckDependencies,
    private readonly deadline: Temporal.Instant,
    private readonly maxSingleReads: number,
  ) {}

  maySingleRead(): boolean {
    return this.singleReads < this.maxSingleReads;
  }

  async movements(
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    after: string | null,
  ): Promise<Exclude<MovementPage, Silent>> {
    return this.answered(() => this.deps.stripeMoney.movements(window, after));
  }

  single<A extends { readonly kind: string }>(
    read: () => Promise<A | Silent>,
  ): Promise<Exclude<A, Silent>> {
    this.singleReads += 1;
    return this.answered(read);
  }

  private async answered<A extends { readonly kind: string }>(
    call: () => Promise<A | Silent>,
  ): Promise<Exclude<A, Silent>> {
    if (this.silence !== null) throw new CheckStopped(this.silence);
    if (Temporal.Instant.compare(this.deps.clock.now(), this.deadline) >= 0) {
      throw new CheckStopped('out-of-time');
    }
    const answer = await call();
    if (answer.kind === 'silent') {
      this.silence = (answer as Silent).reason;
      throw new CheckStopped(this.silence);
    }
    return answer as Exclude<A, Silent>;
  }
}
