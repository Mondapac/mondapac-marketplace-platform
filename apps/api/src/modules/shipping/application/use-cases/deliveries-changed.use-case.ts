import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  MAX_REPORT_DELIVERY_CHANGES,
  type DeliveryChangesPage,
  type DeliveryChangesWindow,
  type ShippingReportingFailure,
} from '../../contracts/shipping-reporting.facade';
import type { DeliveryChangesReader } from '../ports/delivery-changes.reader';

export interface DeliveriesChangedDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly changes: DeliveryChangesReader;
}

interface Input {
  readonly window: DeliveryChangesWindow;
  readonly after: string | null;
  readonly limit: number;
}

const isInstant = (value: unknown): value is Temporal.Instant =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { epochNanoseconds?: unknown }).epochNanoseconds === 'bigint';

/**
 * `shipping.deliveries-changed`: the seller orders whose courier booking, fallback price or fleet
 * fees changed in a window, for reporting's nightly delivery cost reconcile (delivery cost report,
 * PR 1.3). Rule `system`. Ids only; the request is checked whole before any read.
 */
export class DeliveriesChangedQuery extends UseCase<
  Input,
  DeliveryChangesPage,
  ShippingReportingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.deliveries-changed',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveriesChangedDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<DeliveryChangesPage, ShippingReportingFailure>> {
    const window = input?.window;
    const limit = input?.limit;
    if (
      !isInstant(window?.from) ||
      !isInstant(window.to) ||
      window.from.epochNanoseconds >= window.to.epochNanoseconds ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > MAX_REPORT_DELIVERY_CHANGES
    ) {
      return err({ code: 'validation.failed' });
    }
    let after: Id<'SellerOrder'> | null = null;
    if (input.after !== null) {
      const parsed = parseId<'SellerOrder'>(typeof input.after === 'string' ? input.after : '');
      if (!parsed.ok) return err({ code: 'validation.failed' });
      after = parsed.value;
    }
    const read = await this.deps.unitOfWork.run<DeliveryChangesPage, ShippingReportingFailure>(
      context.market,
      async () => {
        // One more than asked tells whether another page follows.
        const ids = await this.deps.changes.changedIn(context.market, window, after, limit + 1);
        const items = ids.slice(0, limit);
        return ok({ items, next: ids.length > limit ? (items[items.length - 1] ?? null) : null });
      },
      { readOnly: true },
    );
    return read.ok ? read : err({ code: 'shipping.unavailable' });
  }
}
