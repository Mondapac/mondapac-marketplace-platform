import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SLIDE_EDIT } from '../../contracts/permissions';
import { submitSlider } from '../slider/slider-flow';
import type { SliderChange } from '../slider/slider-inputs';
import type { SliderAdminView, SliderFailure } from '../slider/slider-views';
import type { SliderDependencies } from '../storefront-dependencies';

/** `storefront.submit-slider`: An editor sends the draft for approval; a later save takes the request back. Audited. Key `storefront.slide.edit`. */
export class SubmitStorefrontSlider extends UseCase<SliderChange, SliderAdminView, SliderFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.submit-slider',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SliderDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SliderChange) {
    return submitSlider(this.deps, context, input.id, input.body);
  }
}
