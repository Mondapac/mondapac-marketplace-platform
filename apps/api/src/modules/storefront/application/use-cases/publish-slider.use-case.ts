import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SLIDE_PUBLISH } from '../../contracts/permissions';
import { publishSlider } from '../slider/slider-flow';
import type { SliderChange } from '../slider/slider-inputs';
import type { SliderAdminView, SliderFailure } from '../slider/slider-views';
import type { SliderDependencies } from '../storefront-dependencies';

/** `storefront.publish-slider`: A platform admin publishes the draft they reviewed; one with a missing part or a link that is not live is refused. Audited. Key `storefront.slide.publish`. */
export class PublishStorefrontSlider extends UseCase<SliderChange, SliderAdminView, SliderFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.publish-slider',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SliderDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SliderChange) {
    return publishSlider(this.deps, context, input.id, input.body);
  }
}
