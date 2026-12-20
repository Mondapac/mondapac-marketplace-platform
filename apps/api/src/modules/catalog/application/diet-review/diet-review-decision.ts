import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { DietReviewApprovedAudit, DietReviewRejectedAudit } from '../../domain/audit';
import { DietReviewDecided as DietReviewDecidedEvent } from '../../domain/events';
import {
  DIET_REVIEW_REJECT_REASONS,
  MAX_DIET_REVIEW_NOTE_CHARS,
  type DietReviewRejectReason,
} from '../../domain/diet-review';
import { isActingAsSession } from '../acting-as';
import type { DietReviewRepository, DietReviewSourceReader } from '../ports/diet-review';

/** The answer of a decision on a Diet review row. */
export interface DietReviewDecided {
  readonly id: string;
  readonly productId: string;
  readonly status: 'approved' | 'rejected';
  readonly version: number;
}

export type DietReviewDecisionFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'diet-review.not-found' }
  | { readonly code: 'diet-review.not-open' }
  | { readonly code: 'diet-review.own-submission' }
  | { readonly code: 'conflict.stale' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

export interface DietReviewDecisionInput {
  readonly id: unknown;
  readonly version: unknown;
  /** Optional, 1 to 2000 characters. Never logged, audited or shown to the seller. */
  readonly note?: unknown;
  /** Reject only: one of the reject reason codes. */
  readonly reason?: unknown;
}

export interface DietReviewDecisionDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly dietReviews: DietReviewRepository;
  readonly dietSources: DietReviewSourceReader;
  readonly audit: AuditWriter;
  /** `catalog.diet-review-decided.v1`, in the decision's unit: search re-indexes the product. */
  readonly outbox: OutboxWriter;
  readonly clock: Clock;
}

const invalid = (path: string, code: string) =>
  err({ code: 'validation.failed', fields: [{ path, code }] } as const);

interface ParsedDecision {
  readonly id: Id<'DietReview'>;
  readonly version: number;
  readonly note: string | null;
  readonly reason: DietReviewRejectReason | null;
}

function parseDecision(
  input: DietReviewDecisionInput,
  kind: 'approve' | 'reject',
): Result<ParsedDecision, Extract<DietReviewDecisionFailure, { code: 'validation.failed' }>> {
  if (typeof input !== 'object' || input === null) return invalid('body', 'type');
  const id = typeof input.id === 'string' ? parseId<'DietReview'>(input.id) : null;
  if (id === null || !id.ok) return invalid('id', 'format');
  const { version } = input;
  if (
    typeof version !== 'number' ||
    !Number.isInteger(version) ||
    version < 1 ||
    version > 2147483647
  ) {
    return invalid('version', 'type');
  }
  let note: string | null = null;
  if (input.note !== undefined && input.note !== null) {
    if (typeof input.note !== 'string') return invalid('note', 'type');
    if (input.note.trim().length === 0) return invalid('note', 'required');
    if (input.note.length > MAX_DIET_REVIEW_NOTE_CHARS) return invalid('note', 'length');
    note = input.note;
  }
  let reason: DietReviewRejectReason | null = null;
  if (kind === 'reject') {
    const known = DIET_REVIEW_REJECT_REASONS.find((code) => code === input.reason);
    if (known === undefined) return invalid('reason', 'value');
    reason = known;
  } else if (input.reason !== undefined) {
    return invalid('reason', 'unknown');
  }
  return ok({ id: id.value, version, note, reason });
}

const logger = new Logger('DietReviewDecide');

/**
 * The one decision on an open Diet review row, approve or reject (diet and allergen DA2), shared
 * by the two use cases. Rule: `catalog.product.approve` and the admin population; never from a
 * Login-as-Seller session. The row must be open (`diet-review.not-open`) at the version the admin
 * saw (`conflict.stale`); the admin behind the revision under review (its author, or the admin
 * acting as its seller) is `diet-review.own-submission` (two people check a claim). One unit: the
 * conditional update on the version, the audit row (codes only; the note is never audited or
 * logged) and `catalog.diet-review-decided.v1` (search re-indexes the product's Offers).
 */
export async function decideDietReview(
  deps: DietReviewDecisionDependencies,
  context: CallContext,
  input: DietReviewDecisionInput,
  kind: 'approve' | 'reject',
): Promise<Result<DietReviewDecided, DietReviewDecisionFailure>> {
  const result = await decide(deps, context, input, kind);
  logger.log({
    msg: `catalog.diet-review-${kind}`,
    code: result.ok ? result.value.status : result.error.code,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return result;
}

async function decide(
  deps: DietReviewDecisionDependencies,
  context: CallContext,
  input: DietReviewDecisionInput,
  kind: 'approve' | 'reject',
): Promise<Result<DietReviewDecided, DietReviewDecisionFailure>> {
  const { actor, market } = context;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
    return err({ code: 'access.denied' });
  }
  if (isActingAsSession(actor)) return err({ code: 'access.denied' });
  const parsed = parseDecision(input, kind);
  if (!parsed.ok) return parsed;
  const { id, version, note, reason } = parsed.value;
  return deps.unitOfWork.run<DietReviewDecided, DietReviewDecisionFailure>(market, async () => {
    const review = await deps.dietReviews.findById(market, id);
    if (review === null) return err({ code: 'diet-review.not-found' } as const);
    if (review.state.status !== 'open') return err({ code: 'diet-review.not-open' } as const);
    if (review.state.version !== version) return err({ code: 'conflict.stale' } as const);
    const facts = await deps.dietSources.rowFacts(
      market,
      [{ productId: review.state.productId, revisionId: review.state.revisionId }],
      'en',
    );
    const authors = facts.get(review.state.revisionId)?.authorAccountIds ?? null;
    // Unreadable authors: refuse (fail closed), never a decision on what may be one's own.
    if (authors === null) return err({ code: 'access.unavailable' } as const);
    if (authors.includes(actor.accountId)) {
      return err({ code: 'diet-review.own-submission' } as const);
    }
    const now = deps.clock.now();
    const decided =
      reason === null
        ? review.approve({ accountId: actor.accountId, note, now })
        : review.reject({ accountId: actor.accountId, reason, note, now });
    if (!decided.ok) {
      return decided.error.code === 'diet-review.not-open'
        ? err({ code: 'diet-review.not-open' } as const)
        : invalid('note', 'invalid');
    }
    if (!(await deps.dietReviews.save(market, review))) {
      return err({ code: 'conflict.stale' } as const);
    }
    await deps.audit.record(
      context,
      reason === null
        ? DietReviewApprovedAudit.entry(review.state.productId, {
            after: { dietReviewId: review.state.id },
          })
        : DietReviewRejectedAudit.entry(review.state.productId, {
            after: { dietReviewId: review.state.id, rejectReason: reason },
          }),
    );
    const status = reason === null ? ('approved' as const) : ('rejected' as const);
    await deps.outbox.append(context, [
      DietReviewDecidedEvent.record({
        aggregateId: review.state.id,
        aggregateVersion: review.state.version,
        occurredAt: now,
        payload: {
          dietReviewId: review.state.id,
          productId: review.state.productId,
          outcome: status,
        },
      }),
    ]);
    return ok({
      id: review.state.id,
      productId: review.state.productId,
      status,
      version: review.state.version,
    });
  });
}
