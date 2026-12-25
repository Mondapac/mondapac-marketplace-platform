import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { isPlatformAdminActor } from '../../../../platform/authz/platform-admin';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLER_ACCESS_APPROVE } from '../../../identity';
import { ChangesRequested } from '../../domain/audit';
import { changesRequestedOn } from '../../domain/business-file-revision';
import {
  parseChangeMarks,
  sameChangeMarks,
  type ChangeMark,
  type ChangeMarkProblem,
  type ChangesRequest,
  type SealedChangeMark,
} from '../../domain/changes-request';
import type { DraftAccessDenied, SellersUnavailable } from '../draft/draft-support';
import type { DraftConflict, FileNotFound } from '../draft/draft-view';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { ChangeNoteCipher } from '../ports/change-note-cipher';
import type { ChangesRequestRepository } from '../ports/changes-request.repository';
import type { SellerAccessReader } from '../ports/seller-access-reader';
import { identityReadFailure } from '../ports/seller-account-directory';
import type { SellerFileRepository } from '../ports/seller-file.repository';
import { openChangesRequest } from '../review/changes-requested-view';

export interface ReviewRequestChangesInput {
  readonly sellerId?: unknown;
  /** Revision N: the pending revision the reviewer read. */
  readonly revisionId?: unknown;
  /** The marks: `{ part, reason, note? }`. A text is personal data: never logged. */
  readonly changes?: unknown;
}

export interface ReviewChangesRequested {
  readonly decision: 'changes-requested';
  readonly revisionId: Id<'BusinessFileRevision'>;
}

export type ReviewRequestChangesFailure =
  | DraftAccessDenied
  | SellersUnavailable
  | FileNotFound
  /** The id is not a submitted application of this seller. */
  | { readonly code: 'review.not-current-revision' }
  | { readonly code: 'file.decision-in-progress' }
  | { readonly code: 'seller-access.wrong-state' }
  /** A decision, an edit, a withdrawal or another request got there first. */
  | DraftConflict
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly (ChangeMarkProblem | { path: string; code: string })[];
    };

export interface ReviewRequestChangesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly files: SellerFileRepository;
  readonly revisions: BusinessFileRevisionRepository;
  readonly changesRequests: ChangesRequestRepository;
  readonly noteCipher: ChangeNoteCipher;
  readonly accessReader: SellerAccessReader;
  readonly audit: AuditWriter;
  readonly outbox: OutboxWriter;
  readonly clock: Clock;
}

/**
 * `review.request-changes` (ADR-0071 decision 1): a reviewer asks the seller to correct marked parts
 * of the pending application instead of deciding it. The same key as a rejection. No decision use
 * case of `identity` is called and the seller stays `pending` there; its state is only read, live.
 *
 * The texts are sealed before the unit. One read-write unit then takes the file's row by the version
 * compare-and-set (as approve, reject, an edit and a withdrawal do), ends the revision
 * `changes-requested` with `UPDATE … WHERE status = 'pending'`, stores the request, writes the audit
 * row (codes only) and appends the event (ids only; its handler sends the mail). Whatever got there
 * first makes this one `conflict.stale`. The same request sent again by the same reviewer is answered
 * as done and writes nothing.
 */
export class ReviewRequestChanges extends UseCase<
  ReviewRequestChangesInput,
  ReviewChangesRequested,
  ReviewRequestChangesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.review-request-changes',
    rule: { kind: 'permissions', allOf: [SELLER_ACCESS_APPROVE.key] },
  };

  readonly #logger = new Logger('ReviewRequestChanges');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewRequestChangesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ReviewRequestChangesInput,
  ): Promise<Result<ReviewChangesRequested, ReviewRequestChangesFailure>> {
    const { market, actor } = context;
    // A request names the person who made it.
    if (actor.kind !== 'authenticated' || !isPlatformAdminActor(actor)) {
      return err({ code: 'access.denied' });
    }
    const seller = typeof input.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
    if (seller === null || !seller.ok) return err({ code: 'file.not-found' });
    const revision =
      typeof input.revisionId === 'string'
        ? parseId<'BusinessFileRevision'>(input.revisionId)
        : null;
    const marks = parseChangeMarks(input.changes);
    if (revision === null || !revision.ok || !marks.ok) {
      const fields = [
        ...(revision === null || !revision.ok ? [{ path: 'revisionId', code: 'format' }] : []),
        ...(marks.ok ? [] : marks.error),
      ];
      return err({ code: 'validation.failed', fields });
    }

    const request = {
      sellerId: seller.value,
      revisionId: revision.value,
      by: actor.accountId,
      marks: marks.value,
    };
    let result: Result<ReviewChangesRequested, ReviewRequestChangesFailure>;
    try {
      result = await this.#request(context, request);
    } catch (error) {
      this.#logger.error({
        msg: 'sellers.review-request-changes.failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      result = err({ code: 'sellers.unavailable' });
    }
    this.#logger.log({
      msg: 'sellers.review-request-changes',
      outcome: result.ok ? 'changes-requested' : result.error.code,
      sellerId: request.sellerId,
      revisionId: request.revisionId,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #request(
    context: CallContext,
    request: {
      readonly sellerId: Id<'Seller'>;
      readonly revisionId: Id<'BusinessFileRevision'>;
      readonly by: Id<'Account'>;
      readonly marks: readonly ChangeMark[];
    },
  ): Promise<Result<ReviewChangesRequested, ReviewRequestChangesFailure>> {
    const { market } = context;
    const { sellerId, revisionId, by, marks } = request;
    const done = ok({ decision: 'changes-requested' as const, revisionId });

    let access;
    try {
      access = await this.deps.accessReader.accessOf(context, sellerId);
    } catch (error) {
      return err(identityReadFailure(error));
    }
    if (access === null) return err({ code: 'file.not-found' });
    if (access !== 'pending') return err({ code: 'seller-access.wrong-state' });

    const sealed: SealedChangeMark[] = [];
    for (const { part, reason, note } of marks) {
      if (note === null) {
        sealed.push({ part, reason, note: null });
        continue;
      }
      const text = await this.deps.noteCipher.seal(market, sellerId, note);
      if (!text.ok) return err({ code: 'sellers.unavailable' });
      sealed.push({ part, reason, note: text.value });
    }

    const written = await this.deps.unitOfWork.run<
      ChangesRequest | null,
      ReviewRequestChangesFailure
    >(market, async () => {
      const { files, revisions, changesRequests, audit, outbox, clock } = this.deps;
      const file = await files.findById(market, sellerId);
      if (file === null) return err({ code: 'file.not-found' });
      const current = await revisions.findById(market, sellerId, revisionId);
      if (current === null || current.kind !== 'onboarding') {
        return err({ code: 'review.not-current-revision' });
      }
      if (current.status === 'changes-requested') {
        return ok(await changesRequests.find(market, sellerId, revisionId));
      }
      if (file.state.decisionIntent !== null) return err({ code: 'file.decision-in-progress' });
      const now = clock.now();
      const ended = changesRequestedOn(current, now);
      if (!ended.ok) return err({ code: 'conflict.stale' });
      file.recordChangesRequest(revisionId, now);
      // The row lock first: from here no save, withdrawal or decision of this file runs.
      if (!(await files.recordDecision(market, file, null))) {
        // A second click waited for the first one's commit: its request is compared below.
        const winner = await revisions.findById(market, sellerId, revisionId);
        return winner?.status === 'changes-requested'
          ? ok(await changesRequests.find(market, sellerId, revisionId))
          : err({ code: 'conflict.stale' });
      }
      if (!(await revisions.saveChangesRequested(market, ended.value))) {
        return err({ code: 'conflict.stale' });
      }
      await changesRequests.add(market, sellerId, {
        revisionId,
        requestedByAccountId: by,
        requestedAt: now,
        marks: sealed,
      });
      await audit.record(
        context,
        ChangesRequested.entry(sellerId, {
          after: {
            revisionId,
            parts: marks.map(({ part }) => part),
            reasons: marks.map(({ reason }) => reason),
          },
        }),
      );
      await outbox.append(context, file.pendingEvents);
      return ok(null);
    });
    if (!written.ok) return written;
    if (written.value === null) return done;

    // Already asked: the same request again is done; another one lost the race.
    const earlier = written.value;
    if (earlier.requestedByAccountId !== by) return err({ code: 'conflict.stale' });
    const opened = await openChangesRequest(this.deps.noteCipher, market, sellerId, earlier);
    if (opened === null) return err({ code: 'sellers.unavailable' });
    return sameChangeMarks(opened.changes, marks) ? done : err({ code: 'conflict.stale' });
  }
}
