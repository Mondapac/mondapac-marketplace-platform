import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal, TimeSpan } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { ApproveSellerAccess } from '../application/use-cases/approve-seller-access.use-case';
import type { EraseSellerAccess } from '../application/use-cases/erase-seller-access.use-case';
import type { FindAccessDecisionsByBasis } from '../application/use-cases/find-access-decisions-by-basis.use-case';
import type { ListSellerAccessDecisions } from '../application/use-cases/list-seller-access-decisions.use-case';
import type { DescribeSellerStatus } from '../application/use-cases/describe-seller-status.use-case';
import type { ReapplySellerAccess } from '../application/use-cases/reapply-seller-access.use-case';
import type { RejectSellerAccess } from '../application/use-cases/reject-seller-access.use-case';
import type { ListRegisteredSellers } from '../application/use-cases/list-registered-sellers.use-case';
import type { NotifyAccessReviewers } from '../application/use-cases/notify-access-reviewers.use-case';
import type { SellerAccessOf } from '../application/use-cases/seller-access-of.use-case';
import type { SellerAccessOfSystem } from '../application/use-cases/seller-access-of-system.use-case';
import type { SellerApprovedSpans } from '../application/use-cases/seller-approved-spans.use-case';
import type { SellerApprovedSpansSystem } from '../application/use-cases/seller-approved-spans-system.use-case';
import type { SellerAccountSummaries } from '../application/use-cases/seller-account-summaries.use-case';
import type { SellerAccessStates } from '../application/use-cases/seller-access-states.use-case';
import type { SellerLastActivity } from '../application/use-cases/seller-last-activity.use-case';
import type { SellerMemberAccounts } from '../application/use-cases/seller-member-accounts.use-case';
import type { SellerIdsByState } from '../application/use-cases/seller-ids-by-state.use-case';
import type {
  AccessDecisionByBasis,
  AccessDecisionsUnavailable,
  FacadeValidationFailed,
  RegisteredSellerPage,
  ReviewerNoticeOutcome,
  ReviewerNoticeUnavailable,
  SellerAccessContract,
  SellerAccessDecisionHistory,
  SellerAccessErasure,
  SellerAccessErasureRefusal,
  SellerAccessDecisionOutcome,
  SellerAccessDecisionRefusal,
  SellerAccessState,
  SellerAccessStateEntry,
  SellerAccessSummary,
  SellerAccountSummary,
  SellerIdsByStatePage,
  SellerLastActivityEntry,
  SellerOwnAccess,
  SellerReapplyOutcome,
  SellerReapplyRefusal,
} from '../contracts/seller-access.contract';

/** The use cases behind the seller-access contract (`sellerAccessOf` has a pair). */
export interface SellerAccessContractUseCases {
  readonly sellerAccessOf: SellerAccessOf;
  readonly sellerAccessOfSystem: SellerAccessOfSystem;
  readonly sellerApprovedSpans: SellerApprovedSpans;
  readonly sellerApprovedSpansSystem: SellerApprovedSpansSystem;
  readonly sellerAccountSummaries: SellerAccountSummaries;
  readonly sellerIdsByState: SellerIdsByState;
  readonly sellerAccessStates: SellerAccessStates;
  readonly listRegisteredSellers: ListRegisteredSellers;
  readonly notifyAccessReviewers: NotifyAccessReviewers;
  readonly approveSellerAccess: ApproveSellerAccess;
  readonly rejectSellerAccess: RejectSellerAccess;
  readonly reapplySellerAccess: ReapplySellerAccess;
  readonly describeSellerStatus: DescribeSellerStatus;
  readonly listSellerAccessDecisions: ListSellerAccessDecisions;
  readonly findAccessDecisionsByBasis: FindAccessDecisionsByBasis;
  readonly eraseSellerAccess: EraseSellerAccess;
  readonly sellerLastActivity: SellerLastActivity;
  readonly sellerMemberAccounts: SellerMemberAccounts;
}

/**
 * The implementation of {@link SellerAccessContract} (identity design 8.1; ADR-0022 decision 6):
 * a class of its own, so the object other modules receive as `IDENTITY_FACADE` does not carry
 * these methods at all. Each method passes the caller's `CallContext` unchanged to one use
 * case through `execute`, so the gate runs.
 */
export class SellerAccessContractImplementation implements SellerAccessContract {
  constructor(private readonly useCases: SellerAccessContractUseCases) {}

  sellerAccessOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<readonly SellerAccessSummary[], AccessDenied | FacadeValidationFailed>> {
    // The one decision of the contract: which of the pair (8.1). The gate still checks the rule.
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.sellerAccessOfSystem
        : this.useCases.sellerAccessOf;
    return useCase.execute(context, { sellerIds });
  }

  sellerApprovedSpansOf(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
    from: Temporal.Instant,
  ): Promise<
    Result<ReadonlyMap<Id<'Seller'>, readonly TimeSpan[]>, AccessDenied | FacadeValidationFailed>
  > {
    const useCase =
      context.actor.kind === 'system'
        ? this.useCases.sellerApprovedSpansSystem
        : this.useCases.sellerApprovedSpans;
    return useCase.execute(context, { sellerIds, from });
  }

  sellerAccountSummaries(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<readonly SellerAccountSummary[], AccessDenied | FacadeValidationFailed>> {
    return this.useCases.sellerAccountSummaries.execute(context, { sellerIds });
  }

  sellerIdsByState(
    context: CallContext,
    query: {
      readonly state: SellerAccessState | null;
      readonly before: Id<'Seller'> | null;
      readonly limit: number;
      readonly reapplyLimitReached?: boolean | null;
    },
  ): Promise<Result<SellerIdsByStatePage, AccessDenied | FacadeValidationFailed>> {
    return this.useCases.sellerIdsByState.execute(context, {
      ...query,
      reapplyLimitReached: query.reapplyLimitReached ?? null,
    });
  }

  sellerAccessStates(
    context: CallContext,
  ): Promise<Result<readonly SellerAccessStateEntry[], AccessDenied>> {
    return this.useCases.sellerAccessStates.execute(context, {});
  }

  async ownAccessOf(context: CallContext): Promise<Result<SellerOwnAccess, AccessDenied>> {
    const result = await this.useCases.describeSellerStatus.execute(context, {});
    if (!result.ok) return result;
    const { sellerId, state, reapplyLimitReached } = result.value;
    return ok({ sellerId, state, reapplyLimitReached });
  }

  listRegisteredSellers(
    context: CallContext,
    page: { readonly after: Id<'Seller'> | null; readonly limit: number },
  ): Promise<Result<RegisteredSellerPage, AccessDenied | FacadeValidationFailed>> {
    return this.useCases.listRegisteredSellers.execute(context, page);
  }

  notifyAccessReviewers(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<
    Result<ReviewerNoticeOutcome, AccessDenied | FacadeValidationFailed | ReviewerNoticeUnavailable>
  > {
    return this.useCases.notifyAccessReviewers.execute(context, { sellerId });
  }

  async approveSellerAccess(
    context: CallContext,
    sellerId: Id<'Seller'>,
    basisId: Id,
  ): Promise<Result<SellerAccessDecisionOutcome, AccessDenied | SellerAccessDecisionRefusal>> {
    const result = await this.useCases.approveSellerAccess.execute(context, { sellerId, basisId });
    return result.ok ? ok(decisionOutcome(result.value, 'seller-access.approved')) : result;
  }

  async rejectSellerAccess(
    context: CallContext,
    sellerId: Id<'Seller'>,
    reason: string,
    basisId: Id,
  ): Promise<Result<SellerAccessDecisionOutcome, AccessDenied | SellerAccessDecisionRefusal>> {
    const result = await this.useCases.rejectSellerAccess.execute(context, {
      sellerId,
      reason,
      basisId,
    });
    return result.ok ? ok(decisionOutcome(result.value, 'seller-access.rejected')) : result;
  }

  reapplySellerAccess(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Result<SellerReapplyOutcome, AccessDenied | SellerReapplyRefusal>> {
    return this.useCases.reapplySellerAccess.execute(context, { sellerId });
  }

  accessDecisionsOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<
    Result<
      SellerAccessDecisionHistory,
      AccessDenied | FacadeValidationFailed | AccessDecisionsUnavailable
    >
  > {
    return this.useCases.listSellerAccessDecisions.execute(context, { sellerId });
  }

  accessDecisionsByBasis(
    context: CallContext,
    items: readonly { readonly sellerId: Id<'Seller'>; readonly basisId: Id }[],
  ): Promise<
    Result<
      readonly AccessDecisionByBasis[],
      AccessDenied | FacadeValidationFailed | AccessDecisionsUnavailable
    >
  > {
    return this.useCases.findAccessDecisionsByBasis.execute(context, { items });
  }

  sellerLastActivity(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<readonly SellerLastActivityEntry[], AccessDenied | FacadeValidationFailed>> {
    return this.useCases.sellerLastActivity.execute(context, { sellerIds });
  }

  sellerMemberAccounts(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Result<readonly Id<'Account'>[], AccessDenied>> {
    return this.useCases.sellerMemberAccounts.execute(context, { sellerId });
  }

  eraseSellerAccess(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<Result<SellerAccessErasure, AccessDenied | SellerAccessErasureRefusal>> {
    return this.useCases.eraseSellerAccess.execute(context, { sellerId });
  }
}

/** The contract's answer to a decision: ids and codes, never the reason or the session count. */
function decisionOutcome(
  value: Pick<SellerAccessDecisionOutcome, 'sellerId' | 'state' | 'decisionId'>,
  code: SellerAccessDecisionOutcome['code'],
): SellerAccessDecisionOutcome {
  return { code, sellerId: value.sellerId, state: value.state, decisionId: value.decisionId };
}
