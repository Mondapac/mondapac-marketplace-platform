import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { viewPublicSeoMedia, type PublicSeoMedia } from '../seo-images/seo-image-flow';
import type { SeoImageDependencies } from '../storefront-dependencies';

/** `storefront.view-public-seo-media`: the share picture URL and the site icon of the public SEO read. */
export class ViewPublicStorefrontSeoMedia extends UseCase<
  { readonly shareRef: string | null },
  PublicSeoMedia,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-public-seo-media',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SeoImageDependencies,
  ) {
    super(gate);
  }
  protected handle(
    context: CallContext,
    input: { readonly shareRef: string | null },
  ): Promise<Result<PublicSeoMedia, never>> {
    return viewPublicSeoMedia(this.deps, context, input);
  }
}
