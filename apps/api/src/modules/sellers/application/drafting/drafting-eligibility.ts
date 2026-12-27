import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { DraftingStanding } from '../../domain/drafting';
import type { DraftAccessDenied, SellersUnavailable } from '../draft/draft-support';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { DraftingSwitch } from '../ports/drafting-switch';
import type { SellerAccessReader } from '../ports/seller-access-reader';
import { identityReadFailure } from '../ports/seller-account-directory';

// Drafting before approval (ADR-0071 decision 2): the one place that says whether a seller may
// prepare its store while it waits. It is not the may-sell contract, and nothing here may stand in
// for `sellingEligibility`.

export type { DraftingStanding };

export interface DraftingEligibilityDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accessReader: SellerAccessReader;
  readonly revisions: BusinessFileRevisionRepository;
  readonly draftingSwitch: DraftingSwitch;
}

/** The refusal of a seller that is not approved, as the gate gives it. */
export type SellerNotApproved = Extract<
  AccessDenied,
  { readonly code: 'access.seller-not-approved' }
>;

/** The contract's `closed`, with its reason. */
export type DraftingFailure = SellerNotApproved | DraftAccessDenied | SellersUnavailable;

const logger = new Logger('SellerDrafting');

/** The refusal of a seller that waits, the same the gate gives for a page that is not open yet. */
export const waitingForApproval: SellerNotApproved = {
  code: 'access.seller-not-approved',
  details: { state: 'pending' },
};

/**
 * The drafting contract for the use cases of `sellers`, with the reason when it is closed. In order:
 * `identity`'s state, read live and outside any unit. `approved`: every check of today still
 * applies, and the caller makes it. `pending`: open only when the Market's switch is on, the file
 * has no approved revision and an onboarding revision was once submitted, whatever its status now
 * (a seller who withdraws to correct something keeps working). Everything else is refused as the
 * gate refuses it; a fault is `sellers.unavailable`. Never cached.
 *
 * It is asked once, before the work: a write already running when a rejection lands may finish
 * (ADR-0071 decision 2, point 4), its result is private.
 */
export async function draftingStandingOf(
  deps: DraftingEligibilityDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
): Promise<Result<DraftingStanding, DraftingFailure>> {
  const { market } = context;
  try {
    const access = await deps.accessReader.accessOf(context, sellerId);
    if (access === 'approved') return ok('approved');
    if (access === 'rejected') {
      return err({ code: 'access.seller-not-approved', details: { state: 'rejected' } });
    }
    if (access !== 'pending') return err({ code: 'access.denied' });
    if (!deps.draftingSwitch.isOpenIn(market.marketId)) return err(waitingForApproval);
    const submitted = await deps.unitOfWork.run(
      market,
      async () => {
        if ((await deps.revisions.findApproved(market, sellerId)) !== null) return ok(false);
        const latest = await deps.revisions.findLatest(market, sellerId);
        return ok(latest?.kind === 'onboarding');
      },
      { readOnly: true },
    );
    if (!submitted.ok) return err({ code: 'sellers.unavailable' });
    return submitted.value ? ok('drafting') : err(waitingForApproval);
  } catch (error) {
    const failure = identityReadFailure(error);
    if (failure.code === 'sellers.unavailable') {
      logger.error({
        msg: 'sellers.drafting-eligibility.failed',
        error: error instanceof Error ? error.name : 'unknown',
        sellerId,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    return err(failure);
  }
}
