import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { heldKeys, type PermissionProbe } from '../../../../platform/list-query';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_PRODUCT_VIEW } from '../../contracts/permissions';
import {
  adminDietReviewFactsOf,
  dietReviewRows,
  type AdminDietReviewFacts,
  type AdminDietReviewRow,
} from '../diet-review/diet-review-rows';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { DietReviewRepository, DietReviewSourceReader } from '../ports/diet-review';
import type { SellerNamesReader } from '../ports/seller-names.reader';

export interface AdminDietReviewViewOutput extends AdminDietReviewRow {
  /** The food facts of the row's revision; null when they could not be read. */
  readonly facts: AdminDietReviewFacts | null;
  /** The admin's note, for a caller holding `catalog.product.approve`; else absent. */
  readonly note?: string | null;
}

export type AdminDietReviewViewFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'diet-review.not-found' };

export interface AdminDietReviewViewDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly dietReviews: DietReviewRepository;
  readonly dietSources: DietReviewSourceReader;
  readonly policy: CatalogMarketPolicy;
  readonly sellerNames: SellerNamesReader;
  readonly productApproveProbe: PermissionProbe;
}

/**
 * `catalog.admin-diet-review-view` (diet and allergen DA2): one row of the Diet review queue in
 * any status, with the food facts of the revision it is about (what the admin checks against the
 * label photo). The note only for a caller who may decide. Rule: `catalog.product.view` and the
 * admin population. Another Market's id and an unknown one are the same `diet-review.not-found`.
 */
export class AdminDietReviewView extends UseCase<
  { readonly id: string },
  AdminDietReviewViewOutput,
  AdminDietReviewViewFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.admin-diet-review-view',
    rule: { kind: 'permissions', allOf: [CATALOG_PRODUCT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminDietReviewViewDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly id: string },
  ): Promise<Result<AdminDietReviewViewOutput, AdminDietReviewViewFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const id = parseId<'DietReview'>(typeof input?.id === 'string' ? input.id : '');
    if (!id.ok) return err({ code: 'diet-review.not-found' });
    let locale: string;
    try {
      locale = this.deps.policy.locales(market).default;
    } catch {
      return err({ code: 'access.unavailable' });
    }
    const { deps } = this;
    const read = await deps.unitOfWork.run(
      market,
      async () => {
        const review = await deps.dietReviews.findById(market, id.value);
        if (review === null) return ok(null);
        const facts = await deps.dietSources.rowFacts(
          market,
          [{ productId: review.state.productId, revisionId: review.state.revisionId }],
          locale,
        );
        return ok({ review, facts });
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    if (read.value === null) return err({ code: 'diet-review.not-found' });
    const { review, facts } = read.value;
    const [row] = await dietReviewRows(deps, context, [review], facts);
    if (row === undefined) return err({ code: 'access.unavailable' });
    const mayDecide = (await heldKeys(context, { approve: deps.productApproveProbe })).has(
      'approve',
    );
    return ok({
      ...row,
      facts: adminDietReviewFactsOf(facts.get(review.state.revisionId)),
      ...(mayDecide ? { note: review.state.note } : {}),
    });
  }
}
