import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SLIDE_READ } from '../../contracts/permissions';
import { listSliders } from '../slider/slider-flow';
import type { SliderFailure, SliderListView } from '../slider/slider-views';
import type { SliderDependencies } from '../storefront-dependencies';

/** `storefront.list-sliders`: The sliders of the Market that are not archived (at most 100), each with its slides on the site now. Key `storefront.slide.read`. */
export class ListStorefrontSliders extends UseCase<void, SliderListView, SliderFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.list-sliders',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SliderDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return listSliders(this.deps, context);
  }
}
