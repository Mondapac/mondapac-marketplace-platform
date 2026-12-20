import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_OWN_PRODUCT_EDIT } from '../../contracts/permissions';
import { MAX_OPEN_PROPOSALS_PER_SELLER, type BrandState } from '../../domain/brand';
import { closedInput, type ValidationFailure } from '../brands/brand-views';
import type { BrandReader } from '../ports/brand.reader';
import type { BrandRepository } from '../ports/brand.repository';
import { sellerOf } from '../own-reads/own-reads.shared';

/** The most proposals the seller's list shows (the newest). */
export const OWN_PROPOSALS_SHOWN = 20;

/**
 * Where a proposal stands, as the seller sees it: `waiting` (a draft), `approved` (the brand is
 * live), `turned-down` (archived by an admin, with the admin's optional note), `merged` (the
 * proposal was folded into another brand) or `archived` (approved, later retired).
 */
export type OwnProposalStatus = 'waiting' | 'approved' | 'turned-down' | 'merged' | 'archived';

export interface OwnBrandProposal {
  readonly id: string;
  readonly name: string;
  readonly status: OwnProposalStatus;
  /** The admin's note when it turned the proposal down; null otherwise. */
  readonly reason: string | null;
  readonly proposedAt: string;
  readonly updatedAt: string;
}

export interface OwnBrandProposalsOutput {
  readonly items: readonly OwnBrandProposal[];
  /** Proposals still waiting for a decision, and the most that may wait at once. */
  readonly openCount: number;
  readonly maxOpen: number;
  /** Whether the seller has a product marked as their own brand (proposing needs one). */
  readonly hasOwnBrandProduct: boolean;
}

export type OwnBrandProposalsFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' } | ValidationFailure;

export interface OwnBrandProposalsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brandReader: BrandReader;
  readonly brands: BrandRepository;
}

export function proposalStatusOf(state: BrandState): OwnProposalStatus {
  if (state.status === 'draft') return 'waiting';
  if (state.status === 'active') return 'approved';
  if (state.mergedIntoId !== null) return 'merged';
  // An admin-approved brand has an approver; a proposal turned down never was approved.
  return state.approvedBy === null ? 'turned-down' : 'archived';
}

/**
 * `own-brand.proposals` (brands v2 phase 4): the brands the seller proposed, newest first, with
 * where each stands, and whether the seller may propose now. Rule: the key
 * `catalog.own-product.edit`, as the product form that shows it; allowed while the seller is not
 * yet approved (the read answers what a later proposal would need). Only the seller's own
 * proposals are read; the admin's note is shown only for one turned down. One read-only unit.
 */
export class OwnBrandProposals extends UseCase<
  Record<string, unknown>,
  OwnBrandProposalsOutput,
  OwnBrandProposalsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.own-brand-proposals',
    rule: { kind: 'permissions', allOf: [CATALOG_OWN_PRODUCT_EDIT.key] },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnBrandProposalsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<OwnBrandProposalsOutput, OwnBrandProposalsFailure>> {
    const sellerId = sellerOf(context);
    if (sellerId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, []);
    if (!body.ok) return body;
    const { market } = context;
    const read = await this.deps.unitOfWork.run(
      market,
      async () =>
        ok({
          rows: await this.deps.brandReader.proposalsBy(market, sellerId, OWN_PROPOSALS_SHOWN),
          own: await this.deps.brandReader.sellerHasOwnBrandProduct(market, sellerId),
          open: await this.deps.brands.openProposalCount(market, sellerId),
        }),
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    const items = read.value.rows.map((state): OwnBrandProposal => {
      const status = proposalStatusOf(state);
      return {
        id: state.id,
        name: state.name,
        status,
        reason: status === 'turned-down' ? state.archiveReason : null,
        proposedAt: state.createdAt.toString(),
        updatedAt: state.updatedAt.toString(),
      };
    });
    return ok({
      items,
      openCount: read.value.open,
      maxOpen: MAX_OPEN_PROPOSALS_PER_SELLER,
      hasOwnBrandProduct: read.value.own,
    });
  }
}
