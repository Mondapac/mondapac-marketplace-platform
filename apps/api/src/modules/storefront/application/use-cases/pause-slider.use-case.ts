import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SLIDE_PAUSE } from '../../contracts/permissions';
import { setSliderPaused } from '../slider/slider-flow';
import type { SliderRef } from '../slider/slider-inputs';
import type { SliderAdminView, SliderFailure } from '../slider/slider-views';
import type { SliderDependencies } from '../storefront-dependencies';

/** `storefront.pause-slider`: A whole slider leaves the site at once. Audited. Key `storefront.slide.pause`. */
export class PauseStorefrontSlider extends UseCase<SliderRef, SliderAdminView, SliderFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.pause-slider',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_PAUSE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SliderDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SliderRef) {
    return setSliderPaused(this.deps, context, input.id, true);
  }
}
