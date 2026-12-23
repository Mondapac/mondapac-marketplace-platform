import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SLIDE_EDIT } from '../../contracts/permissions';
import { restoreSliderVersion } from '../slider/slider-flow';
import type { SliderChange } from '../slider/slider-inputs';
import type { SliderAdminView, SliderFailure } from '../slider/slider-views';
import type { SliderDependencies } from '../storefront-dependencies';

/** `storefront.restore-slider-version`: An editor copies an earlier published version into the draft. Audited. Key `storefront.slide.edit`. */
export class RestoreStorefrontSliderVersion extends UseCase<
  SliderChange,
  SliderAdminView,
  SliderFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.restore-slider-version',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SliderDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SliderChange) {
    return restoreSliderVersion(this.deps, context, input.id, input.body);
  }
}
