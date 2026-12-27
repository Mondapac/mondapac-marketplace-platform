import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OnSaleSpansMap } from '../../contracts/catalog.facade';
import {
  readOnSaleSpans,
  type OnSaleSpansDependencies,
  type OnSaleSpansInput,
} from '../offers/on-sale-spans-read';
import type { OfferSellUnitsFailure } from '../offers/offer-sell-units-request';

/** `onSaleSpans` for event handlers and jobs: rule `system`, the same answer. */
export class OnSaleSpansSystemQuery extends UseCase<
  OnSaleSpansInput,
  OnSaleSpansMap,
  OfferSellUnitsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.on-sale-spans-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OnSaleSpansDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: OnSaleSpansInput) {
    return readOnSaleSpans(this.deps, context, input);
  }
}
