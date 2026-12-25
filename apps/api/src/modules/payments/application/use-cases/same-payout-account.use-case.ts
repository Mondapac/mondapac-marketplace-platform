import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type {
  PayoutAccountMatch,
  PayoutAccountMatchFailure,
} from '../../contracts/payments-account-match.facade';
import type { ConnectedAccountStore } from '../ports/connected-account-store';
import type { PayoutAccountFingerprints } from '../ports/payout-account-fingerprints';

export interface SamePayoutAccountInput {
  readonly first: Id<'Seller'>;
  readonly second: Id<'Seller'>;
}

export interface SamePayoutAccountDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: ConnectedAccountStore;
  readonly fingerprints: PayoutAccountFingerprints;
}

/**
 * `payments.same-payout-account`: whether two shops are paid into the same bank account, for the
 * shop referral of marketing (R16). Rule `system`. One shared account is `same`, also when a shop
 * lists others; anything Stripe does not show completely is `unknown`, never `different`.
 */
export class SamePayoutAccount extends UseCase<
  SamePayoutAccountInput,
  PayoutAccountMatch,
  PayoutAccountMatchFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.same-payout-account',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SamePayoutAccountDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { first, second }: SamePayoutAccountInput,
  ): Promise<Result<PayoutAccountMatch, PayoutAccountMatchFailure>> {
    if (![first, second].every((id) => typeof id === 'string' && parseId(id).ok)) {
      return err({ code: 'validation.failed' });
    }
    if (first === second) return ok('same');
    const { market } = context;
    const stored = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.accounts.recordsOf(market, [first, second])),
      { readOnly: true },
    );
    if (!stored.ok) return err({ code: 'payments.unavailable' });
    const refs = [first, second].map((id) => stored.value.get(id)?.accountRef ?? null);
    const seen: (readonly string[])[] = [];
    for (const ref of refs) {
      if (ref === null) return ok('unknown');
      const read = await this.deps.fingerprints.fingerprintsOf(ref);
      if (!read.ok) {
        // A refused request stays refused, so a person decides; anything else is asked again.
        return read.error.code === 'payment.provider-rejected'
          ? ok('unknown')
          : err({ code: 'payments.unavailable' });
      }
      if (read.value === null) return ok('unknown');
      seen.push(read.value);
    }
    const [mine, theirs] = seen as [readonly string[], readonly string[]];
    return ok(mine.some((fingerprint) => theirs.includes(fingerprint)) ? 'same' : 'different');
  }
}
