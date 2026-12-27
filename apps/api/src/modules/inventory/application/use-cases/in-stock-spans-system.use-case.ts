import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { InStockSpansMap } from '../../contracts/inventory.facade';
import type { AvailabilityFailure } from '../availability/read-availability';
import {
  readInStockSpans,
  type InStockSpansDependencies,
  type InStockSpansInput,
} from '../availability/read-in-stock-spans';

/** `inStockSpans` for event handlers and jobs: rule `system`, the same answer. */
export class InStockSpansSystemQuery extends UseCase<
  InStockSpansInput,
  InStockSpansMap,
  AvailabilityFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'inventory.in-stock-spans-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: InStockSpansDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: InStockSpansInput) {
    return readInStockSpans(this.deps, context, input);
  }
}
