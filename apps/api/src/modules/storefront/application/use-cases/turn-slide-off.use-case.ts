import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SLIDE_PAUSE } from '../../contracts/permissions';
import { switchSliderSlide } from '../slider/slider-flow';
import type { SliderSlideRef } from '../slider/slider-inputs';
import type { SliderAdminView, SliderFailure } from '../slider/slider-views';
import type { SliderDependencies } from '../storefront-dependencies';

/** `storefront.turn-slide-off`: One slide of the published version leaves the site at once. Audited. Key `storefront.slide.pause`. */
export class TurnStorefrontSlideOff extends UseCase<
  SliderSlideRef,
  SliderAdminView,
  SliderFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.turn-slide-off',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_PAUSE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SliderDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SliderSlideRef) {
    return switchSliderSlide(this.deps, context, input, false);
  }
}
