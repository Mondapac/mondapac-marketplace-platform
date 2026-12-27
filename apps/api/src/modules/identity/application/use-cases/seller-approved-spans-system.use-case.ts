import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  readApprovedSpans,
  type SellerApprovedSpansDependencies,
  type SellerApprovedSpansInput,
  type SellerApprovedSpansMap,
} from '../sellers/read-approved-spans';
import type { SellerAccessOfFailure } from '../sellers/read-seller-access';

/** `sellerApprovedSpansOf` for event handlers and jobs: rule `system`, the same answer. */
export class SellerApprovedSpansSystem extends UseCase<
  SellerApprovedSpansInput,
  SellerApprovedSpansMap,
  SellerAccessOfFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.seller-approved-spans-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerApprovedSpansDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: SellerApprovedSpansInput,
  ): Promise<Result<SellerApprovedSpansMap, SellerAccessOfFailure>> {
    return readApprovedSpans(this.deps, context, input);
  }
}
