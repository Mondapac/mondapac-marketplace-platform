import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { MARKETING_MAIL_SLOT_RETENTION_DAYS } from '../../domain/marketing-mail-limits';
import type { MarketingMailSlotRepository } from '../ports/marketing-mail-slot.repository';

/** Rows deleted per unit, and units per run; the next run continues. */
export const MARKETING_MAIL_SLOT_PURGE_BATCH = 1000;
export const MAX_MARKETING_MAIL_SLOT_PURGE_BATCHES = 50;

export interface PurgeMarketingMailSlotsOutput {
  readonly slots: number;
}

/**
 * `notifications.purge-marketing-mail-slots` (marketing plan PR 5.3): for one Market, deletes the
 * weekly slots of customers whose last marketing mail is 30 days old, long after it stopped
 * counting. Safe to run twice and concurrently. Rule `system`: run by the daily job only.
 */
export class PurgeMarketingMailSlots extends UseCase<
  Record<string, never>,
  PurgeMarketingMailSlotsOutput,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.purge-marketing-mail-slots',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: {
      readonly unitOfWork: UnitOfWork;
      readonly slots: MarketingMailSlotRepository;
      readonly clock: Clock;
    },
  ) {
    super(gate);
  }

  protected async handle({
    market,
  }: CallContext): Promise<
    Result<PurgeMarketingMailSlotsOutput, { readonly code: 'access.denied' }>
  > {
    const cutoff = this.deps.clock
      .now()
      .subtract({ hours: MARKETING_MAIL_SLOT_RETENTION_DAYS * 24 });
    let slots = 0;
    for (let batch = 0; batch < MAX_MARKETING_MAIL_SLOT_PURGE_BATCHES; batch += 1) {
      const done = await this.deps.unitOfWork.run(market, async () =>
        ok(
          await this.deps.slots.purgeLatestBefore(market, cutoff, MARKETING_MAIL_SLOT_PURGE_BATCH),
        ),
      );
      if (!done.ok) return err({ code: 'access.denied' });
      slots += done.value;
      if (done.value < MARKETING_MAIL_SLOT_PURGE_BATCH) break;
    }
    return ok({ slots });
  }
}
