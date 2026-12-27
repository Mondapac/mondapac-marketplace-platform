import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_SELLER_FILE_REVIEW } from '../../contracts/permissions';
import {
  blocksApproval,
  blocksSubmit,
  registerStateOf,
  staleReasonOf,
  type RegisterStaleReason,
  type RegisterCheckerKind,
  type RegisterMismatch,
  type RegisterState,
} from '../../domain/register-check';
import { registerStandingOfPending, type RegisterStanding } from '../../domain/review-check';
import type { AccessUnavailable } from '../draft/draft-support';
import { sameIndex } from '../tax-registration/tax-standing';
import type { FileNotFound } from '../draft/draft-view';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { RegisterCheckRepository } from '../ports/register-check.repository';
import type { RegisterLookupPolicy } from '../ports/register-lookup-policy';
import type { SellerFileRepository } from '../ports/seller-file.repository';

/** The seller whose file is read: from the path of the admin route. */
export interface ReviewRegisterCheckReadInput {
  readonly sellerId?: unknown;
}

/**
 * The register state of a file's current identifier, as a reviewer sees it (design 3.4, 7.7,
 * ux 3.2a). **No register value and no business data**: the outcome, the mismatch flags and the
 * instants are results kept in clear (Q-M8), so no key is used and the read is not one of the
 * audited decrypting reads (design 9).
 */
export interface ReviewRegisterCheckView {
  /** `none`: the Market has no register lookup ("record a manual check", ux 3.2a). */
  readonly lookup: 'configured' | 'none';
  /** Whether the file holds an identifier of the Market's scheme to check. */
  readonly identifierSaved: boolean;
  /** `not-performed` when there is no result, the Market has no lookup or no identifier is saved. */
  readonly state: RegisterState;
  readonly mismatches: readonly RegisterMismatch[];
  /**
   * Why a `stale` state is stale: the result aged out, or the draft changed after the check
   * (Hassan M1; the flags of such a result are not shown). Null for every other state.
   */
  readonly staleReason: RegisterStaleReason | null;
  /** ISO instant of the latest answer, or null. */
  readonly checkedAt: string | null;
  readonly checkedBy: RegisterCheckerKind | null;
  /** A definite negative closes the submission (AC 31). */
  readonly blocksSubmit: boolean;
  /**
   * Whether the file or one of its submissions holds a business name that came from the register, so
   * that the reviewer can delete it on the register's notice (`review.remove-register-name`).
   */
  readonly registerNameStored: boolean;
  /**
   * Approval is blocked on this state until a manual register check is recorded (AC 32). It speaks
   * of the register's answer only and knows no manual check: `review.read` has the guard's answer.
   */
  readonly blocksApproval: boolean;
}

export type ReviewRegisterCheckReadFailure = FileNotFound | AccessUnavailable;

export interface ReviewRegisterCheckReadDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly files: SellerFileRepository;
  readonly revisions: BusinessFileRevisionRepository;
  readonly registerChecks: RegisterCheckRepository;
  readonly registerPolicy: RegisterLookupPolicy;
  readonly clock: Clock;
}

/**
 * `review.register-check-read` (sellers design 6.2, 7.7; slice 4a): a reviewer reads the register
 * state of one seller's current identifier. Rule `permissions [sellers.seller-file.review]`
 * (platform scope). The seller id comes from the path and is read with the request's Market, so a
 * seller of another Market, an unknown id and a malformed id are all `file.not-found`,
 * byte-identical (AC 1). It never calls the register (the re-lookup is slice 7a-read) and never
 * decrypts anything; the manual link needs the identifier in clear and waits for
 * `sellers.business-details.view` (7a-read). Read in one read-only unit (ADR-0025).
 */
export class ReviewRegisterCheckRead extends UseCase<
  ReviewRegisterCheckReadInput,
  ReviewRegisterCheckView,
  ReviewRegisterCheckReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.review-register-check-read',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_FILE_REVIEW.key] },
  };

  readonly #logger = new Logger('ReviewRegisterCheckRead');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewRegisterCheckReadDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ReviewRegisterCheckReadInput,
  ): Promise<Result<ReviewRegisterCheckView, ReviewRegisterCheckReadFailure>> {
    const result = await this.read(context, input ?? {});
    this.#logger.log({
      msg: 'sellers.review-register-check-read',
      code: result.ok ? result.value.state : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  private async read(
    context: CallContext,
    input: ReviewRegisterCheckReadInput,
  ): Promise<Result<ReviewRegisterCheckView, ReviewRegisterCheckReadFailure>> {
    const parsed = typeof input.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
    if (parsed === null || !parsed.ok) return err({ code: 'file.not-found' });
    const sellerId = parsed.value;
    const { market } = context;
    const { unitOfWork, files, revisions, registerChecks, registerPolicy, clock } = this.deps;
    const settings = registerPolicy.settingsOf(market);

    try {
      const read = await unitOfWork.run(
        market,
        async () => {
          const file = await files.findById(market, sellerId);
          if (file === null) return ok(null);
          const index = file.state.draft.identifier?.index ?? null;
          const check =
            settings.kind === 'configured' && index !== null
              ? await registerChecks.find(market, sellerId, index)
              : null;
          const registerNameStored =
            file.state.draft.businessNameFromRegister ||
            (await revisions.findWithRegisterName(market, sellerId)).length > 0;
          const pending = await revisions.findPending(market, sellerId);
          return ok({
            // Only a submission of this very number: the result is another one's otherwise.
            submitted:
              pending !== null && sameIndex(pending.identifierIndex, index)
                ? { snapshot: pending.register, submittedAt: pending.createdAt }
                : null,
            registerNameStored,
            identifierSaved: index !== null,
            check,
            changedAt: file.state.lastChangedAt,
            fileVersion: file.state.version,
          });
        },
        { readOnly: true },
      );
      if (!read.ok) return err({ code: 'access.unavailable' });
      if (read.value === null) return err({ code: 'file.not-found' });
      const { identifierSaved, registerNameStored, submitted, check, changedAt, fileVersion } =
        read.value;
      const now = clock.now();
      const { state, staleReason } = ((): RegisterStanding => {
        if (settings.kind !== 'configured') return { state: 'not-performed', staleReason: null };
        const maxAge = settings.maxResultAgeDays;
        if (submitted !== null) return registerStandingOfPending(check, submitted, now, maxAge);
        return {
          state: registerStateOf(check, now, maxAge, changedAt, fileVersion),
          staleReason: staleReasonOf(check, now, maxAge, changedAt, fileVersion),
        };
      })();
      return ok({
        lookup: settings.kind === 'configured' ? 'configured' : 'none',
        identifierSaved,
        registerNameStored,
        state,
        mismatches: state === 'active' && check !== null ? check.mismatches : [],
        staleReason,
        checkedAt: state === 'not-performed' || check === null ? null : check.checkedAt.toString(),
        checkedBy: state === 'not-performed' || check === null ? null : check.checkedBy.kind,
        blocksSubmit: blocksSubmit(state),
        blocksApproval: blocksApproval(state, false),
      });
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }
}
