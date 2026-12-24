import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SHIPPING_COURIER_INVOICE_VIEW } from '../../../shipping';
import {
  MAX_COURIER_FACTS,
  type CourierDeliveryFacts,
  type CourierDeliveryFactsAnswer,
} from '../../contracts/ordering-courier-invoice.facade';
import {
  formatSellerOrderReference,
  parseOrderReferenceMatch,
  type OrderReferenceCode,
  type OrderReferenceMatch,
} from '../../domain/order-reference';
import type { CourierDeliveryFactsReader } from '../ports/courier-delivery-facts.reader';

export interface CourierDeliveryFactsInput {
  readonly references: readonly string[];
  readonly sellerOrderIds: readonly string[];
}

export interface CourierDeliveryFactsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly courierFacts: CourierDeliveryFactsReader;
}

const isTextList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) &&
  value.length <= MAX_COURIER_FACTS &&
  value.every((item) => typeof item === 'string');

/**
 * `ordering.courier-delivery-facts`: the reference and the frozen courier quote of the seller orders
 * a courier's invoice names, for shipping. Rule `permissions [shipping.courier-invoice.view]`: it
 * answers what the platform expected to pay a fleet, so shipping's own key guards it. One read-only
 * unit in the caller's Market; an id or reference of another Market is simply absent.
 */
export class CourierDeliveryFactsQuery extends UseCase<
  CourierDeliveryFactsInput,
  CourierDeliveryFactsAnswer,
  AccessDenied | { readonly code: 'validation.failed' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.courier-delivery-facts',
    rule: { kind: 'permissions', allOf: [SHIPPING_COURIER_INVOICE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CourierDeliveryFactsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CourierDeliveryFactsInput,
  ): Promise<Result<CourierDeliveryFactsAnswer, { readonly code: 'validation.failed' }>> {
    if (!isTextList(input?.references) || !isTextList(input.sellerOrderIds)) {
      return err({ code: 'validation.failed' });
    }
    const ids = new Set<Id<'SellerOrder'>>();
    for (const text of input.sellerOrderIds) {
      const id = parseId<'SellerOrder'>(text);
      if (!id.ok) return err({ code: 'validation.failed' });
      ids.add(id.value);
    }
    const matches = new Map<string, OrderReferenceMatch>();
    const codes = new Set<OrderReferenceCode>();
    for (const text of input.references) {
      const match = parseOrderReferenceMatch(text);
      if (match === null) continue;
      matches.set(text, match);
      if (match.kind === 'id') ids.add(match.id as Id<'SellerOrder'>);
      else codes.add(match.code);
    }
    const { market } = context;
    const read = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.courierFacts.find(market, [...ids], [...codes])),
      { readOnly: true },
    );
    if (!read.ok) return read;

    const facts = new Map<Id<'SellerOrder'>, CourierDeliveryFacts>();
    const byCode = new Map<string, { id: Id<'SellerOrder'>; position: number }[]>();
    for (const record of read.value) {
      facts.set(record.sellerOrderId, {
        reference: formatSellerOrderReference(record.code, record.position),
        quote: record.quote,
      });
      const parts = byCode.get(record.code) ?? [];
      parts.push({ id: record.sellerOrderId, position: record.position });
      byCode.set(record.code, parts);
    }
    const byReference = new Map<string, readonly Id<'SellerOrder'>[]>();
    for (const [text, match] of matches) {
      const found =
        match.kind === 'id'
          ? [match.id as Id<'SellerOrder'>].filter((id) => facts.has(id))
          : (byCode.get(match.code) ?? [])
              .filter(({ position }) => match.position === null || position === match.position)
              .map(({ id }) => id);
      if (found.length > 0) byReference.set(text, found);
    }
    return ok({ byReference, facts });
  }
}
