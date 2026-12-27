import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  sellingSpansFor,
  type SellingSpansDependencies,
  type SellingSpansFailure,
  type SellingSpansInput,
} from './selling-spans.use-case';
import type { SellingSpansMap } from '../../contracts/sellers.facade';

/** `sellingSpansOf` for event handlers and jobs: rule `system`, the same answer. */
export class SellingSpansSystem extends UseCase<
  SellingSpansInput,
  SellingSpansMap,
  SellingSpansFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.selling-spans-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellingSpansDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: SellingSpansInput,
  ): Promise<Result<SellingSpansMap, SellingSpansFailure>> {
    return sellingSpansFor(this.deps, context, input);
  }
}
