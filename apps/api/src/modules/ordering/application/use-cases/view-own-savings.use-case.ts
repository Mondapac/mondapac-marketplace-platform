import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { WalletFacade } from '../../../wallet';
import { isActingAsSession } from '../acting-as';
import { customerAccountId } from '../customer-caller';
import type { OrderingPolicy } from '../ports/ordering-policy';
import type { OrderSavings, OwnSavingsReader } from '../ports/own-savings.reader';
import type { MarketZones } from '../ports/ship-to-retention.repository';

export interface OwnSavingsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly savings: OwnSavingsReader;
  readonly wallet: Pick<WalletFacade, 'ownPromoCreditSpent'>;
  readonly policy: Pick<OrderingPolicy, 'currency'>;
  readonly zones: MarketZones;
  readonly clock: Clock;
}

/** What the buyer saved in one calendar year of the Market, in minor units of `currency`. */
export interface OwnSavings extends OrderSavings {
  readonly year: number;
  readonly currency: string;
  /** Promo store credit spent. Credit from refunds is the buyer's own money and is not counted. */
  readonly creditMinor: bigint;
}

export type OwnSavingsFailure = {
  readonly code: 'access.denied' | 'ordering.check-unavailable';
};

type Input = Record<string, never>;

/**
 * `ordering.view-own-savings`: what the signed-in customer saved since 1 January (marketing plan PR
 * 3.9): discounts on goods and on delivery, and promo store credit, on what they bought and kept.
 * Rule `own-resources`, and not in an acting-as session. A part that cannot be read fails the whole answer: a sum without it would be
 * wrong. A Market whose wallet is off has no credit to count.
 */
export class ViewOwnSavings extends UseCase<Input, OwnSavings, OwnSavingsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.view-own-savings',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnSavingsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<OwnSavings, OwnSavingsFailure>> {
    const accountId = customerAccountId(context);
    if (accountId === null || isActingAsSession(context.actor))
      return err({ code: 'access.denied' });
    const { market } = context;
    const { year, window } = yearSoFar(this.deps.clock.now(), this.deps.zones.zoneOf(market));
    const currency = this.deps.policy.currency(market);
    const credit = await this.deps.wallet.ownPromoCreditSpent(context, window);
    if (!credit.ok && credit.error.code !== 'wallet.disabled') {
      return err({
        code:
          credit.error.code === 'access.denied' ? 'access.denied' : 'ordering.check-unavailable',
      });
    }
    if (credit.ok && credit.value.currency !== currency) {
      return err({ code: 'ordering.check-unavailable' });
    }
    const orders = await this.deps.unitOfWork.run<OrderSavings, never>(
      market,
      async () => ok(await this.deps.savings.savingsOf(market, accountId, window)),
      { readOnly: true },
    );
    if (!orders.ok) return orders;
    return ok({
      ...orders.value,
      year,
      currency,
      creditMinor: credit.ok ? credit.value.amount : 0n,
    });
  }
}

/** The calendar year of `now` in `zone`, from its first moment to just after `now`. */
function yearSoFar(now: Temporal.Instant, zone: string) {
  const { year } = now.toZonedDateTimeISO(zone);
  const from = Temporal.PlainDate.from({ year, month: 1, day: 1 })
    .toZonedDateTime(zone)
    .toInstant();
  return { year, window: { from, to: now.add({ milliseconds: 1 }) } };
}
