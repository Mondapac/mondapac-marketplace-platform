import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SLIDE_PUBLISH } from '../../contracts/permissions';
import { setSliderPaused } from '../slider/slider-flow';
import type { SliderRef } from '../slider/slider-inputs';
import type { SliderAdminView, SliderFailure } from '../slider/slider-views';
import type { SliderDependencies } from '../storefront-dependencies';

/** `storefront.resume-slider`: A paused slider is shown again at once. Audited. Key `storefront.slide.publish`. */
export class ResumeStorefrontSlider extends UseCase<SliderRef, SliderAdminView, SliderFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.resume-slider',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SliderDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SliderRef) {
    return setSliderPaused(this.deps, context, input.id, false);
  }
}
