import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  MAX_REPORT_REGIONS,
  type ShippingReportingFailure,
} from '../../contracts/shipping-reporting.facade';
import { reportIdsOf } from '../report-ids';
import type { ShippingDependencies } from '../shipping-dependencies';

/**
 * `shipping.delivery-service-areas`: the ServiceArea code of the drop-off of some charged quotes,
 * for `customers`' rule-based groups (marketing plan PR 5.2). Rule `system`. The postcode is read
 * and mapped here; only the area's code leaves shipping. When the areas cannot be read it answers
 * `shipping.unavailable`, never "in no area", so the caller tries again.
 */
export class DeliveryServiceAreasQuery extends UseCase<
  { readonly quoteIds: unknown },
  ReadonlyMap<string, string>,
  ShippingReportingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.delivery-service-areas',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<ShippingDependencies, 'unitOfWork' | 'quotes' | 'carrierPolicy'>,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly quoteIds: unknown },
  ): Promise<Result<ReadonlyMap<string, string>, ShippingReportingFailure>> {
    const quoteIds = reportIdsOf<'DeliveryQuote'>(input?.quoteIds, MAX_REPORT_REGIONS);
    if (quoteIds === null) return err({ code: 'validation.failed' });
    if (quoteIds.length === 0) return ok(new Map());
    const { market } = context;
    const read = await this.deps.unitOfWork.run<
      ReadonlyMap<Id<'DeliveryQuote'>, string>,
      ShippingReportingFailure
    >(market, async () => ok(await this.deps.quotes.dropoffPostcodesOf(market, quoteIds)), {
      readOnly: true,
    });
    if (!read.ok) return err({ code: 'shipping.unavailable' });
    const areas = new Map<string, string>();
    try {
      for (const [quoteId, postcode] of read.value) {
        const area = await this.deps.carrierPolicy.serviceAreaOf(market, postcode);
        if (area !== null) areas.set(quoteId, area);
      }
    } catch {
      return err({ code: 'shipping.unavailable' });
    }
    return ok(areas);
  }
}
