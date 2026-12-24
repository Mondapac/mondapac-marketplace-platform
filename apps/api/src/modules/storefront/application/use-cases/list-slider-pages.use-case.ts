import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_PAGE_READ, STOREFRONT_SLIDE_READ } from '../../contracts/permissions';
import type { PagePreviewDependencies } from '../page-preview-flow';
import type { SliderRef } from '../slider/slider-inputs';
import {
  listSliderPages,
  type SliderPage,
  type SliderPagesFailure,
} from '../slider/slider-page-preview-flow';

/**
 * `storefront.list-slider-pages`: the pages that hold a slider and whether each can be previewed
 * with it, for Preview page in the slider's editor. Names pages, so it needs both read keys.
 */
export class ListStorefrontSliderPages extends UseCase<
  SliderRef,
  readonly SliderPage[],
  SliderPagesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.list-slider-pages',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_READ.key, STOREFRONT_PAGE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PagePreviewDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: SliderRef) {
    return listSliderPages(this.deps, context, input.id);
  }
}
