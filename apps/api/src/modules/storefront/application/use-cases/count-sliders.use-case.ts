import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SLIDE_READ } from '../../contracts/permissions';
import {
  countSliders,
  type SliderCounts,
  type SliderListFailure,
} from '../slider/slider-list-flow';
import type { SliderDependencies } from '../storefront-dependencies';

/** `storefront.count-sliders`: how many sliders each view of the list holds. Key `storefront.slide.read`. */
export class CountStorefrontSliders extends UseCase<
  { readonly query?: unknown },
  SliderCounts,
  SliderListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.count-sliders',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SliderDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return countSliders(this.deps, context, input);
  }
}
