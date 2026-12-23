import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SLIDE_READ } from '../../contracts/permissions';
import {
  sliderSchedules,
  type SliderListFailure,
  type SliderScheduleView,
} from '../slider/slider-list-flow';
import type { SliderDependencies } from '../storefront-dependencies';

/**
 * `storefront.view-slider-schedule`: the published sliders' slides by their own times over the next
 * 30 days, and where a slider has nothing to show (CMS › Sliders › Schedule). Key
 * `storefront.slide.read`.
 */
export class ViewStorefrontSliderSchedule extends UseCase<
  void,
  SliderScheduleView,
  SliderListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-slider-schedule',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SliderDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return sliderSchedules(this.deps, context);
  }
}
