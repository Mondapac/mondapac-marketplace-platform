import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SLIDE_READ } from '../../contracts/permissions';
import { viewSlider } from '../slider/slider-flow';
import type { SliderRef } from '../slider/slider-inputs';
import type { SliderAdminView, SliderFailure } from '../slider/slider-views';
import type { SliderDependencies } from '../storefront-dependencies';

/** `storefront.view-slider`: One slider for the editor: draft, what buyers see, every slide now, what a publish still lacks and the published versions. Key `storefront.slide.read`. */
export class ViewStorefrontSlider extends UseCase<SliderRef, SliderAdminView, SliderFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-slider',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SliderDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SliderRef) {
    return viewSlider(this.deps, context, input.id);
  }
}
