import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ASSISTANT_SELLER_USE } from '../../contracts/permissions';
import type { AssistantDependencies } from '../assistant-dependencies';
import { confirmBulkEdit, type BulkEditCard, type BulkEditFailure } from '../bulk-edit-flow';

export interface ConfirmBulkEditInput {
  readonly conversationId: unknown;
  readonly text?: unknown;
  readonly status?: unknown;
  readonly change: unknown;
  /** The count the confirmation card showed. */
  readonly offers: unknown;
}

/**
 * `assistant.confirm-seller-bulk-edit`: the seller's own Continue on a large bulk edit the
 * assistant asked about (seller assistant phase 2): the change set is made from the seller's own
 * Offers list search with the closed instruction, no model. Rule: `assistant.seller-assistant.use`;
 * the price or stock right, the Market's switch, the plan's `bulk-edit` feature and the open set
 * limit are checked in the flow. Nothing is saved to an Offer.
 */
export class ConfirmSellerBulkEdit extends UseCase<
  ConfirmBulkEditInput,
  BulkEditCard,
  BulkEditFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.confirm-seller-bulk-edit',
    rule: { kind: 'permissions', allOf: [ASSISTANT_SELLER_USE.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AssistantDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ConfirmBulkEditInput) {
    return confirmBulkEdit(this.deps, context, input);
  }
}
