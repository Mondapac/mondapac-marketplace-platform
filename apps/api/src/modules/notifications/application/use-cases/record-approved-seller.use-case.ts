import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SellerFirstDaysDependencies } from '../seller-first-days-flow';

/** One delivery of `identity.seller-access-approved.v1`. */
export interface RecordApprovedSellerInput {
  readonly delivery: EventDelivery;
  readonly sellerId: string;
  readonly approvedAt: Temporal.Instant;
}

export type RecordApprovedSellerOutcome = 'recorded' | 'already-recorded';

/**
 * `notifications.record-approved-seller` (seller sign-up PR 3.4; rule `system`): keeps the id and the
 * approval instant of a newly approved seller for the two mails of its first days. A seller approved
 * before this existed has no row and gets neither mail.
 */
export class RecordApprovedSeller extends UseCase<
  RecordApprovedSellerInput,
  RecordApprovedSellerOutcome,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.record-approved-seller',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerFirstDaysDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: RecordApprovedSellerInput,
  ): Promise<Result<RecordApprovedSellerOutcome, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const sellerId = parseId<'Seller'>(input.sellerId);
    if (!sellerId.ok) throw new Error('record-approved-seller: the event holds a bad id');
    const done = await this.deps.unitOfWork.runOnce(market, input.delivery, async () =>
      ok(
        await this.deps.firstDays.record(market, {
          sellerId: sellerId.value,
          approvedAt: input.approvedAt,
        }),
      ),
    );
    if (!done.ok) throw new Error('record-approved-seller: the inbox unit failed');
    return ok(done.value.handled && done.value.value ? 'recorded' : 'already-recorded');
  }
}
