import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { sessionSellerOf } from '../../../../platform/work-queue/count-work-queue';
import { ORDERING_SELLER_ORDER_VIEW } from '../../../ordering';
import { marketDayOf } from '../../domain/facts';
import {
  registrationWarningOf,
  twelveMonthsUntil,
  type RegistrationWarning,
} from '../../domain/registration-warning';
import type { MarketZone } from '../ports/market-zone';
import type { RegistrationWarningSources } from '../ports/registration-warning-sources';
import type { SellerTaxReader } from '../ports/seller-tax-reader';

export interface RegistrationWarningDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly reader: SellerTaxReader;
  readonly sources: RegistrationWarningSources;
  readonly zone: MarketZone;
  readonly clock: Clock;
}

export interface SellerRegistrationWarningAnswer {
  readonly currency: string;
  /** Null: nothing to say. It never means that the seller need not register. */
  readonly warning: RegistrationWarning | null;
}

/**
 * `reporting.view-seller-registration-warning` (tax section PR 4.2): whether the session seller's own
 * sales come near the limit from which it must register for tax. Rule: the key
 * `ordering.seller-order.view`, as the sales figures it is made of; denied while the seller is not
 * approved. Always the session's own seller, never from input. A registered seller is told nothing, and
 * its sales are not read; one whose status is unknown is told, because it may not be registered.
 *
 * Worked out on each read: nothing about a seller's turnover is stored, and no list shows it. It does
 * not ask whether the history backfill has finished, as the reports do: sales missing until then can
 * only make a warning late, and no warning is no statement.
 */
export class ViewSellerRegistrationWarning extends UseCase<
  Record<string, never>,
  SellerRegistrationWarningAnswer,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-seller-registration-warning',
    rule: { kind: 'permissions', allOf: [ORDERING_SELLER_ORDER_VIEW.key] },
    whenSellerNotApproved: 'deny',
    whenActingAs: 'allow',
  };

  readonly #logger = new Logger('ViewSellerRegistrationWarning');

  constructor(
    gate: UseCaseGate,
    private readonly deps: RegistrationWarningDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<SellerRegistrationWarningAnswer, AccessDenied>> {
    const sellerId = sessionSellerOf(context);
    if (sellerId === null) return err({ code: 'access.denied' });
    const { market } = context;
    const { unitOfWork, reader, sources, zone, clock } = this.deps;
    const currency = zone.currencyOf(market);
    const none = ok({ currency, warning: null });
    try {
      const rule = await sources.rule(context);
      if (rule === null) return none;
      if ((await sources.registered(context, sellerId)) === true) return none;
      const sellerZone = (await sources.zoneOf(context, sellerId)) ?? zone.zoneOf(market);
      const today = marketDayOf(clock.now(), sellerZone);
      const period = { from: twelveMonthsUntil(today), to: today };
      const read = await unitOfWork.run(
        market,
        async () => ok(await reader.sellerDays(market, sellerId, currency, period)),
        { readOnly: true },
      );
      if (!read.ok) return err({ code: 'access.unavailable' });
      return ok({ currency, warning: registrationWarningOf(read.value, rule, today) });
    } catch (error) {
      // The class only: a store error may carry a statement or a value.
      this.#logger.error({
        msg: 'reporting.seller-registration-warning.read-failed',
        errorClass: error instanceof Error ? error.constructor.name : typeof error,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }
  }
}
