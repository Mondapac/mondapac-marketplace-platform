import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { BrandProposalDecided } from '../../domain/events';
import type { BrandMergeStore } from '../ports/brand-merge.store';
import type { BrandRepository } from '../ports/brand.repository';

/** Held notices published per unit, and the most units one run takes. */
export const BRAND_MERGE_NOTICE_BATCH = 50;
const NOTICE_MAX_BATCHES = 10;

export interface SendBrandMergeNoticesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brands: BrandRepository;
  readonly merges: BrandMergeStore;
  readonly clock: Clock;
  readonly outbox: OutboxWriter;
}

/**
 * `catalog.send-brand-merge-notices` (brands upgrade PR 2.1, design section 6 "seller notice"): a
 * seller's proposal that an admin merged into a listed brand is told so only after a 15 minute
 * hold, so an Undo in that time cancels it. For each of this Market's held notices that is due, in
 * one unit: the run is marked sent and, while the proposal still stands merged, the brand's
 * `catalog.brand-proposal-decided.v1` (outcome `merged`) is published; the seller's panel notice
 * and the result mail follow from it as for any decision. Rule `system`; safe to run twice and
 * concurrently (a notice another run marked is skipped by its version).
 */
export class SendBrandMergeNotices extends UseCase<
  Record<string, never>,
  { readonly sent: number; readonly skipped: number },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.send-brand-merge-notices',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SendBrandMergeNoticesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<
    Result<{ readonly sent: number; readonly skipped: number }, { readonly code: 'access.denied' }>
  > {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const { deps } = this;
    let sent = 0;
    let skipped = 0;
    for (let batch = 0; batch < NOTICE_MAX_BATCHES; batch += 1) {
      const unit = await deps.unitOfWork.run<number, never>(market, async () => {
        const now = deps.clock.now();
        const due = await deps.merges.dueNotices(market, now, BRAND_MERGE_NOTICE_BATCH);
        for (const notice of due) {
          if (!(await deps.merges.markNoticeSent(market, notice.runId, notice.runVersion))) {
            continue;
          }
          const brand = await deps.brands.findById(market, notice.sourceBrandId);
          const state = brand?.state ?? null;
          if (
            state === null ||
            state.proposedBySellerId === null ||
            state.status !== 'archived' ||
            state.mergedIntoId === null
          ) {
            skipped += 1;
            continue;
          }
          await deps.outbox.append(context, [
            BrandProposalDecided.record({
              aggregateId: state.id,
              aggregateVersion: state.version,
              occurredAt: now,
              payload: { brandId: state.id, sellerId: state.proposedBySellerId, outcome: 'merged' },
            }),
          ]);
          sent += 1;
        }
        return ok(due.length);
      });
      if (!unit.ok || unit.value < BRAND_MERGE_NOTICE_BATCH) break;
    }
    return ok({ sent, skipped });
  }
}
