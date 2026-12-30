import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OwnRatesFailure } from '../../contracts/commission-payouts-own-rates.facade';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../contracts/permissions';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import { ownRateAt } from '../rate-flow';

/**
 * `commission-payouts.list-own-rates`: the sellers with a rate of their own in force now, for the
 * admin's Sellers list. The key is that of one seller's rate card.
 */
export class ListOwnRates extends UseCase<
  readonly Id<'Seller'>[] | null,
  ReadonlyMap<Id<'Seller'>, number>,
  OwnRatesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.list-own-rates',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionPayoutsDependencies,
  ) {
    super(gate);
  }

  protected handle({ market }: CallContext, sellerIds: readonly Id<'Seller'>[] | null) {
    const { clock, sellerSettings, unitOfWork } = this.deps;
    return unitOfWork.run<ReadonlyMap<Id<'Seller'>, number>, OwnRatesFailure>(
      market,
      async () => {
        const now = clock.now();
        const rates = new Map<Id<'Seller'>, number>();
        for (const [sellerId, versions] of await sellerSettings.ratesOf(market, sellerIds)) {
          const rate = ownRateAt(versions, now);
          if (rate !== null) rates.set(sellerId, rate);
        }
        return ok(rates);
      },
      { readOnly: true },
    );
  }
}
