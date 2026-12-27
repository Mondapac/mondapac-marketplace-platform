import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { BOUNCE_BLOCK_DAYS, COMPLAINT_KEPT_DAYS } from '../../domain/mail-block';
import type { MailBlockRepository } from '../ports/mail-block.repository';

/** Rows deleted per unit, and units per run; the next run continues. */
export const MAIL_BLOCK_PURGE_BATCH = 1000;
export const MAX_MAIL_BLOCK_PURGE_BATCHES = 50;

export interface PurgeMailBlocksOutput {
  readonly blocks: number;
}

/**
 * `notifications.purge-mail-blocks` (Connections PR 9): for one Market, deletes the marks of addresses
 * that no longer stop a mail: bounces and released blocks after 180 days, complaints after 24 months.
 * Safe to run twice and concurrently. Rule `system`: run by the daily job only.
 */
export class PurgeMailBlocks extends UseCase<
  Record<string, never>,
  PurgeMailBlocksOutput,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.purge-mail-blocks',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: {
      readonly unitOfWork: UnitOfWork;
      readonly blocks: MailBlockRepository;
      readonly clock: Clock;
    },
  ) {
    super(gate);
  }

  protected async handle({
    market,
  }: CallContext): Promise<Result<PurgeMailBlocksOutput, { readonly code: 'access.denied' }>> {
    const now = this.deps.clock.now();
    const before = {
      endedBefore: now.subtract({ hours: BOUNCE_BLOCK_DAYS * 24 }),
      complaintsBefore: now.subtract({ hours: COMPLAINT_KEPT_DAYS * 24 }),
    };
    let blocks = 0;
    for (let batch = 0; batch < MAX_MAIL_BLOCK_PURGE_BATCHES; batch += 1) {
      const done = await this.deps.unitOfWork.run(market, async () =>
        ok(await this.deps.blocks.purge(market, before, MAIL_BLOCK_PURGE_BATCH)),
      );
      if (!done.ok) return err({ code: 'access.denied' });
      blocks += done.value;
      if (done.value < MAIL_BLOCK_PURGE_BATCH) break;
    }
    return ok({ blocks });
  }
}
