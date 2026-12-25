import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type {
  PayoutAccountChange,
  PayoutAccountMatchFailure,
} from '../../contracts/payments-account-match.facade';
import type { ConnectedAccountStore } from '../ports/connected-account-store';

export interface PayoutAccountChangeInput {
  readonly sellerId: Id<'Seller'>;
  readonly since: Temporal.Instant;
}

export interface PayoutAccountChangeDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: ConnectedAccountStore;
  readonly clock: Clock;
}

/** `initial` is only ever a shop's first change, so the newest few always tell. */
const NEWEST = 5;

/**
 * `payments.payout-account-change`: whether a shop changed its payout account after a moment, or
 * waits after a change, for the shop referral of marketing (R16). Rule `system`. Yes or no only.
 */
export class PayoutAccountChangeOf extends UseCase<
  PayoutAccountChangeInput,
  PayoutAccountChange,
  PayoutAccountMatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.payout-account-change',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PayoutAccountChangeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { sellerId, since }: PayoutAccountChangeInput,
  ): Promise<Result<PayoutAccountChange, PayoutAccountMatchFailure>> {
    if (typeof sellerId !== 'string' || !parseId(sellerId).ok) {
      return err({ code: 'validation.failed' });
    }
    if (!(since instanceof Temporal.Instant)) return err({ code: 'validation.failed' });
    const { market } = context;
    const read = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.accounts.changesOf(market, sellerId, NEWEST)),
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'payments.unavailable' });
    const now = this.deps.clock.now();
    const changes = read.value.filter((change) => change.kind !== 'initial');
    const isAfter = (at: Temporal.Instant | null, moment: Temporal.Instant) =>
      at !== null && at.epochMilliseconds > moment.epochMilliseconds;
    return ok({
      changed: changes.some((change) => isAfter(change.detectedAt, since)),
      waiting: changes.some((change) => isAfter(change.coolingOffUntil, now)),
    });
  }
}
