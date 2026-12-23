import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SLIDE_EDIT } from '../../contracts/permissions';
import { saveSliderDraft } from '../slider/slider-flow';
import type { SliderChange } from '../slider/slider-inputs';
import type { SliderAdminView, SliderFailure } from '../slider/slider-views';
import type { SliderDependencies } from '../storefront-dependencies';

/** `storefront.save-slider-draft`: An editor saves the whole slider document as the draft; buyers see nothing until it is published. A stale `expectedVersion` is a conflict. Audited. Key `storefront.slide.edit`. */
export class SaveStorefrontSliderDraft extends UseCase<
  SliderChange,
  SliderAdminView,
  SliderFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.save-slider-draft',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SliderDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SliderChange) {
    return saveSliderDraft(this.deps, context, input.id, input.body);
  }
}
