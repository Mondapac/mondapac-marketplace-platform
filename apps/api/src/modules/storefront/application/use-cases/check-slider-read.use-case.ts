import { ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SLIDE_READ } from '../../contracts/permissions';

/**
 * `storefront.check-slider-read`: answers whether the calling admin holds `storefront.slide.read`. A
 * probe for the content a brand merge moves, which names sliders only to who may see them. It
 * reads and changes nothing.
 */
export class CheckStorefrontSliderRead extends UseCase<
  Record<string, never>,
  true,
  { readonly code: string }
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.check-slider-read',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_READ.key] },
  };

  constructor(gate: UseCaseGate) {
    super(gate);
  }

  protected handle(): Promise<Result<true, { readonly code: string }>> {
    return Promise.resolve(ok(true as const));
  }
}
