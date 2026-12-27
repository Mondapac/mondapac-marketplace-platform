import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLER_ACCESS_APPROVE } from '../../../identity';
import { SELLERS_SELLER_FILE_REVIEW } from '../../contracts/permissions';
import { RegisterNameRemoved } from '../../domain/audit';
import { withdrawn } from '../../domain/business-file-revision';
import { draftRequirementsOf, type SellersUnavailable } from '../draft/draft-support';
import type { FileNotFound } from '../draft/draft-view';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { RegisterCheckRepository } from '../ports/register-check.repository';
import type { RevisionContentSealer, SealedRevision } from '../ports/revision-content-sealer';
import type { SellerFileRepository } from '../ports/seller-file.repository';
import type { SellerMarketPolicy } from '../ports/seller-market-policy';
import { lockedFile } from '../register/register-lookup';

/** The seller whose registered name is deleted: from the path of the admin route. */
export interface ReviewRemoveRegisterNameInput {
  readonly sellerId?: unknown;
}

export interface RegisterNameRemovedView {
  /** The seller's waiting application was withdrawn: it held the name, and the seller sends it again. */
  readonly submissionWithdrawn: boolean;
}

export type ReviewRemoveRegisterNameFailure =
  | FileNotFound
  | SellersUnavailable
  | { readonly code: 'access.denied' }
  /** Nothing of this seller holds a name that came from the register. */
  | { readonly code: 'review.no-register-name' }
  | { readonly code: 'file.decision-in-progress' }
  | { readonly code: 'conflict.stale' };

export interface ReviewRemoveRegisterNameDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly files: SellerFileRepository;
  readonly revisions: BusinessFileRevisionRepository;
  readonly registerChecks: RegisterCheckRepository;
  readonly sealer: RevisionContentSealer;
  readonly policy: SellerMarketPolicy;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

/**
 * `review.remove-register-name` (ADR-0071 decision 3; the register's agreement: on notice, delete all
 * copies of what it withdraws): an admin deletes the name that came from the register from everything
 * of one seller that holds it, approved or not. Rule `permissions [sellers.seller-file.review,
 * identity.seller-access.approve]`: it takes back an application and changes an approved one, so it
 * needs what a decision needs. An unknown, malformed or foreign id is `file.not-found` (AC 1).
 *
 * The contents are opened and sealed again without the name outside any unit. Then one unit, under the
 * file's lock: the draft loses the name; a waiting submission is withdrawn, because it was built on it;
 * each marked revision gets its content without the name (a trigger lets nothing else through); the hash
 * of a shown name goes; the audit row says that it was done, never the name. A revision that was
 * submitted in between makes it `conflict.stale`. A name the seller typed is never touched.
 */
export class ReviewRemoveRegisterName extends UseCase<
  ReviewRemoveRegisterNameInput,
  RegisterNameRemovedView,
  ReviewRemoveRegisterNameFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.review-remove-register-name',
    rule: {
      kind: 'permissions',
      allOf: [SELLERS_SELLER_FILE_REVIEW.key, SELLER_ACCESS_APPROVE.key],
    },
  };

  readonly #logger = new Logger('ReviewRemoveRegisterName');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewRemoveRegisterNameDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ReviewRemoveRegisterNameInput,
  ): Promise<Result<RegisterNameRemovedView, ReviewRemoveRegisterNameFailure>> {
    let result: Result<RegisterNameRemovedView, ReviewRemoveRegisterNameFailure>;
    try {
      result = await this.remove(context, input ?? {});
    } catch (error) {
      // The error's class only: its message may quote a value.
      this.#logger.error({
        msg: 'sellers.review-remove-register-name.failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      result = err({ code: 'sellers.unavailable' });
    }
    this.#logger.log({
      msg: 'sellers.review-remove-register-name',
      code: result.ok ? 'removed' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  private async remove(
    context: CallContext,
    input: ReviewRemoveRegisterNameInput,
  ): Promise<Result<RegisterNameRemovedView, ReviewRemoveRegisterNameFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const parsed = typeof input.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
    if (parsed === null || !parsed.ok) return err({ code: 'file.not-found' });
    const sellerId = parsed.value;
    const { market } = context;
    const { unitOfWork, files, revisions, registerChecks, sealer, outbox, audit, clock } =
      this.deps;
    const requirements = draftRequirementsOf(this.deps.policy, market);
    if (requirements === null) return err({ code: 'sellers.unavailable' });

    const read = await unitOfWork.run(
      market,
      async () => {
        const file = await files.findById(market, sellerId);
        return ok({ file, marked: await revisions.findWithRegisterName(market, sellerId) });
      },
      { readOnly: true },
    );
    if (!read.ok || read.value.file === null) return err({ code: 'file.not-found' });
    const { marked } = read.value;
    if (marked.length === 0 && !read.value.file.state.draft.businessNameFromRegister) {
      return err({ code: 'review.no-register-name' });
    }

    const without = new Map<Id<'BusinessFileRevision'>, SealedRevision>();
    for (const { id, sealed, contentHash } of marked) {
      const content = await sealer.open(market, sellerId, sealed);
      if (!content.ok) return err({ code: 'sellers.unavailable' });
      // A content that is not the submitted one never gets a new, valid hash.
      const hashed = await sealer.hash(market, sellerId, content.value);
      if (!hashed.ok || hashed.value !== contentHash) {
        this.#logger.error({
          msg: 'sellers.review-remove-register-name.content-hash-mismatch',
          revisionId: id,
          marketId: market.marketId,
          correlationId: context.correlationId,
        });
        return err({ code: 'sellers.unavailable' });
      }
      const again = await sealer.seal(market, sellerId, { ...content.value, businessName: '' });
      if (!again.ok) return err({ code: 'sellers.unavailable' });
      without.set(id, again.value);
    }

    return unitOfWork.run<RegisterNameRemovedView, ReviewRemoveRegisterNameFailure>(
      market,
      async () => {
        const file = await lockedFile(this.deps, market, sellerId);
        if (file === null) return err({ code: 'conflict.stale' });
        const now = clock.now();
        const removed = file.removeRegisterName(now, requirements);
        if (!removed.ok) return removed;
        if (removed.value && !(await files.saveDraft(market, file))) {
          return err({ code: 'conflict.stale' });
        }
        const pending = await revisions.findPending(market, sellerId);
        const submissionWithdrawn = pending?.businessNameFromRegister === true;
        if (pending !== null && submissionWithdrawn) {
          const closed = withdrawn(pending, 'edited', 'admin', now);
          if (!closed.ok || !(await revisions.saveWithdrawal(market, closed.value))) {
            return err({ code: 'conflict.stale' });
          }
          file.recordWithdrawal({ revisionId: pending.id, cause: 'edited', byKind: 'admin' }, now);
          await outbox.append(context, file.pendingEvents);
        }
        const still = await revisions.findWithRegisterName(market, sellerId);
        for (const { id } of still) {
          const sealed = without.get(id);
          if (
            sealed === undefined ||
            !(await revisions.replaceWithoutRegisterName(market, sellerId, id, sealed))
          ) {
            return err({ code: 'conflict.stale' });
          }
        }
        await registerChecks.forgetShownNames(market, sellerId);
        await audit.record(
          context,
          RegisterNameRemoved.entry(sellerId, {
            after: { revisions: still.length, submissionWithdrawn },
          }),
        );
        return ok({ submissionWithdrawn });
      },
    );
  }
}
