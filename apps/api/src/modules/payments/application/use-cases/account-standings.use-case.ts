import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AccountFollowUpFailure } from '../../contracts';
import { accountStandingOf, type AccountStanding } from '../../domain/account-follow-up';
import type { PaymentsDependencies } from '../payments-dependencies';

const MAX_IDS = 100;

/**
 * `payments.account-standings` (lawyer's answer 8): whether each seller has a payout account, for the
 * job of `sellers` that follows up who has none. Rule `system`. Stored state only: no Stripe call.
 */
export class AccountStandings extends UseCase<
  { readonly sellerIds: readonly Id<'Seller'>[] },
  ReadonlyMap<string, AccountStanding>,
  AccountFollowUpFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.account-standings',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<PaymentsDependencies, 'unitOfWork' | 'accounts'>,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { sellerIds }: { readonly sellerIds: readonly Id<'Seller'>[] },
  ): Promise<Result<ReadonlyMap<string, AccountStanding>, AccountFollowUpFailure>> {
    if (sellerIds.length > MAX_IDS || sellerIds.some((id) => !parseId(id).ok)) {
      return err({ code: 'validation.failed' });
    }
    return this.deps.unitOfWork.run<ReadonlyMap<string, AccountStanding>, AccountFollowUpFailure>(
      context.market,
      async () => {
        const accounts = await this.deps.accounts.recordsOf(context.market, sellerIds);
        return ok(
          new Map(sellerIds.map((id) => [id, accountStandingOf(accounts.get(id) ?? null)])),
        );
      },
      { readOnly: true },
    );
  }
}
