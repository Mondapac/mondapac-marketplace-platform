import type { CallContext, Result } from '@mondapac/shared-kernel';
import { err } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_STORE_PROFILE_VIEW } from '../../contracts/permissions';
import { logDraftOutcome, sellerActorOf } from '../draft/draft-support';
import {
  draftingStandingOf,
  type DraftingEligibilityDependencies,
} from '../drafting/drafting-eligibility';
import {
  loadStoreProfileView,
  type StoreProfileFailure,
  type StoreProfileReadDependencies,
  type StoreProfileView,
} from '../store-profile/store-profile';

export type { StoreProfileView };

export type StoreProfilePageDependencies = StoreProfileReadDependencies &
  DraftingEligibilityDependencies;

/**
 * `store-profile.read` (sellers design 6.2 `my-store-profile.read`; slice 12 part 2): the
 * seller's own About text, logo and banner. Rule `permissions [sellers.store-profile.view]`,
 * for an approved seller, or one that waits with an application it sent (the drafting contract,
 * ADR-0071 decision 2). An actor that is not a seller of this Market gets `access.denied`. The text is opened with the seller's own key.
 */
export class StoreProfileRead extends UseCase<
  Record<string, never>,
  StoreProfileView,
  StoreProfileFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.store-profile-read',
    rule: { kind: 'permissions', allOf: [SELLERS_STORE_PROFILE_VIEW.key] },
    whenSellerNotApproved: 'allow',
    whenActingAs: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StoreProfilePageDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<StoreProfileView, StoreProfileFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    const standing = await draftingStandingOf(this.deps, context, owner.sellerId);
    const view = standing.ok
      ? await loadStoreProfileView(this.deps, context, owner, standing.value)
      : standing;
    logDraftOutcome(
      'store-profile-read',
      context,
      owner.sellerId,
      view.ok ? 'read' : view.error.code,
    );
    return view;
  }
}
