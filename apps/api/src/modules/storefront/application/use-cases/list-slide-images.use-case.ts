import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SLIDE_READ } from '../../contracts/permissions';
import {
  listSlideImages,
  type SlideImageFailure,
  type SlideImageListView,
} from '../slide-images/slide-image-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * `storefront.list-slide-images` (popup upgrade PR 3.3): the pictures of the slide image library,
 * newest first, for the picture pickers of the panel. The library's own read key: a picture may
 * belong to a campaign buyers have not seen yet, so another content key alone does not list them.
 */
export class ListStorefrontSlideImages extends UseCase<
  { readonly query?: unknown },
  SlideImageListView,
  SlideImageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.list-slide-images',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return listSlideImages(this.deps, context, input);
  }
}
