import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SLIDE_READ } from '../../contracts/permissions';
import {
  listSliderPage,
  type SliderListFailure,
  type SliderListPage,
} from '../slider/slider-list-flow';
import type { SliderDependencies } from '../storefront-dependencies';

/**
 * `storefront.list-slider-page`: one view and page of the sliders (CMS › Sliders super list, PR
 * 3.1), searched, filtered and sorted. Key `storefront.slide.read`.
 */
export class ListStorefrontSliderPage extends UseCase<
  { readonly query?: unknown },
  SliderListPage,
  SliderListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.list-slider-page',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SliderDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return listSliderPage(this.deps, context, input);
  }
}
