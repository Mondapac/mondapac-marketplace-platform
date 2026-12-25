import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SLIDE_READ } from '../../contracts/permissions';
import { slideChoices, type SlideChoice } from '../campaign-content-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

export type { SlideChoice };

/** `storefront.list-slide-choices`: every slide of the Market's sliders by name, for a picker. */
export class ListStorefrontSlideChoices extends UseCase<void, readonly SlideChoice[], never> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.list-slide-choices',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return slideChoices(this.deps, context);
  }
}
