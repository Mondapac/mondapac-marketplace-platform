import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import {
  MAX_DELIVERY_MATCHES,
  type DeliveryMatches,
  type DeliveryMatchRequest,
  type ReportingReadFailure,
} from '../../contracts/ordering-reporting.facade';
import { ORDERING_ORDER_VIEW } from '../../contracts/permissions';
import { parseOrderReference, type ParsedOrderReference } from '../../domain/order-reference';
import { MAX_SEARCH_LENGTH, MIN_SEARCH_LENGTH } from '../read-flow';
import type { DeliveryRowLabelsDependencies } from './delivery-row-labels.use-case';

const logger = new Logger('DeliveriesMatching');

/**
 * `ordering.deliveries-matching` (delivery cost report, PR 2.3): which paid courier seller orders an
 * admin means by an order reference or by a customer's name, for the search of the Deliveries list
 * (reporting stores neither). Key `ordering.order.view`, a platform admin acting as themselves; the
 * name search also needs identity's customer key. The text is matched, never echoed or logged.
 */
export class DeliveriesMatchingQuery extends UseCase<
  DeliveryMatchRequest,
  DeliveryMatches,
  ReportingReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.deliveries-matching',
    rule: { kind: 'permissions', allOf: [ORDERING_ORDER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryRowLabelsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: DeliveryMatchRequest,
  ): Promise<Result<DeliveryMatches, ReportingReadFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const { reference, customerName } = (input ?? {}) as {
      readonly reference?: unknown;
      readonly customerName?: unknown;
    };
    if (customerName === undefined) {
      const parsed = parseOrderReference(reference);
      if (parsed === null) return err({ code: 'validation.failed' });
      return this.read(context, parsed, false);
    }
    const name = typeof customerName === 'string' ? customerName.trim() : '';
    const { length } = [...name];
    if (reference !== undefined || length < MIN_SEARCH_LENGTH || length > MAX_SEARCH_LENGTH) {
      return err({ code: 'validation.failed' });
    }
    let found;
    try {
      found = await this.deps.labels.customerAccountsMatching(context, name);
    } catch {
      // Never the text or the error (it may name the term).
      logger.warn({
        msg: 'ordering.deliveries-matching.lookup-failed',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }
    const { accountIds, capped, searched } = found;
    if (accountIds.length === 0) return ok({ sellerOrderIds: [], capped, searched });
    return this.read(context, { accountIds }, capped);
  }

  private async read(
    context: CallContext,
    by: ParsedOrderReference | { readonly accountIds: readonly Id<'Account'>[] },
    capped: boolean,
  ): Promise<Result<DeliveryMatches, ReportingReadFailure>> {
    const { market } = context;
    const read = await this.deps.unitOfWork.run<readonly Id<'SellerOrder'>[], ReportingReadFailure>(
      market,
      async () => ok(await this.deps.deliveries.matching(market, by, MAX_DELIVERY_MATCHES + 1)),
      { readOnly: true },
    );
    if (!read.ok) return read;
    return ok({
      sellerOrderIds: read.value.slice(0, MAX_DELIVERY_MATCHES),
      capped: capped || read.value.length > MAX_DELIVERY_MATCHES,
      searched: true,
    });
  }
}
