import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type PermissionKey,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { SellerOrdersPlacedInFailure } from '../../contracts';
import type { OrderingDependencies } from '../checkout-flow';

/** `sellers`' key of the change the number is for; only the declaring module can brand it, so it is cast here. */
const TAX_REGISTRATION_KEY = 'sellers.tax-registration.manage' as PermissionKey;

interface Input {
  readonly sellerId?: unknown;
  readonly spans?: unknown;
}

/** The most spans one call may ask for: more than a seller's history of tax periods needs. */
export const PLACED_IN_MAX_SPANS = 50;

/**
 * `ordering.seller-orders-placed-in`: how many paid orders of one seller were placed in some spans
 * of time, for the admin who prepares a tax registration change (ADR-0073 decision 2.7). Rule
 * `permissions [sellers.tax-registration.manage]`, the key of that change. One number, nothing else.
 */
export class SellerOrdersPlacedIn extends UseCase<Input, number, SellerOrdersPlacedInFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.seller-orders-placed-in',
    rule: { kind: 'permissions', allOf: [TAX_REGISTRATION_KEY] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderingDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<number, SellerOrdersPlacedInFailure>> {
    const sellerId = typeof input?.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
    const spans = input?.spans;
    if (sellerId === null || !sellerId.ok || !areSpans(spans)) {
      return err({ code: 'validation.failed' });
    }
    return this.deps.unitOfWork.run<number, SellerOrdersPlacedInFailure>(
      context.market,
      async () => ok(await this.deps.orders.countPlacedIn(context.market, sellerId.value, spans)),
      { readOnly: true },
    );
  }
}

interface Span {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
}

/** One to {@link PLACED_IN_MAX_SPANS} spans, none of them empty. */
export const areSpans = (value: unknown): value is readonly Span[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.length <= PLACED_IN_MAX_SPANS &&
  value.every(isSpan);

const isSpan = (value: unknown): value is Span => {
  const { from, to } = (value ?? {}) as { from?: unknown; to?: unknown };
  return (
    from instanceof Temporal.Instant &&
    to instanceof Temporal.Instant &&
    Temporal.Instant.compare(from, to) < 0
  );
};
