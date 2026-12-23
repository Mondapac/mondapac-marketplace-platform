import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SLIDE_EDIT } from '../../contracts/permissions';
import { archiveSlider } from '../slider/slider-flow';
import type { SliderChange } from '../slider/slider-inputs';
import type { SliderFailure } from '../slider/slider-views';
import type { SliderDependencies } from '../storefront-dependencies';

/** `storefront.archive-slider`: An editor archives a slider that buyers do not see; its versions are kept. Audited. Key `storefront.slide.edit`. */
export class ArchiveStorefrontSlider extends UseCase<SliderChange, null, SliderFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.archive-slider',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SliderDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SliderChange) {
    return archiveSlider(this.deps, context, input.id, input.body);
  }
}
