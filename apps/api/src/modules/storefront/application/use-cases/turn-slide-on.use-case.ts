import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SLIDE_PUBLISH } from '../../contracts/permissions';
import { switchSliderSlide } from '../slider/slider-flow';
import type { SliderSlideRef } from '../slider/slider-inputs';
import type { SliderAdminView, SliderFailure } from '../slider/slider-views';
import type { SliderDependencies } from '../storefront-dependencies';

/** `storefront.turn-slide-on`: One slide that was off is shown again at once; refused while its link is not live. Audited. Key `storefront.slide.publish`. */
export class TurnStorefrontSlideOn extends UseCase<SliderSlideRef, SliderAdminView, SliderFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.turn-slide-on',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SliderDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SliderSlideRef) {
    return switchSliderSlide(this.deps, context, input, true);
  }
}
