import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SLIDE_READ } from '../../../storefront';
import {
  viewSliderStats,
  type SliderCountDependencies,
  type SliderCountFailure,
  type SliderStatsView,
} from '../slider-count-flow';

export type { SliderStatsView };

/**
 * `engagement.view-slider-stats`: an admin reads how often the slides of up to 100 sliders were
 * seen and clicked, per slide, screen class and UTC day (needs storefront's `storefront.slide.read`,
 * the key that opens CMS > Sliders). Aggregate numbers only; nothing about who saw or clicked is
 * kept.
 */
export class ViewSliderStats extends UseCase<
  { readonly query: Readonly<Record<string, unknown>> },
  SliderStatsView,
  SliderCountFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'engagement.view-slider-stats',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SliderCountDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly query: Readonly<Record<string, unknown>> },
  ) {
    return viewSliderStats(this.deps, context, input);
  }
}
