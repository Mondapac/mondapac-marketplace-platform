import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  readSiteIconFile,
  type SeoImageBytes,
  type SeoImageFailure,
} from '../seo-images/seo-image-flow';
import type { SeoImageDependencies } from '../storefront-dependencies';

/** `storefront.view-site-icon-file`: one site icon file, with no session. */
export class ViewStorefrontSiteIconFile extends UseCase<
  { readonly version: unknown; readonly file: unknown },
  SeoImageBytes,
  SeoImageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-site-icon-file',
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
    input: { readonly version: unknown; readonly file: unknown },
  ) {
    return readSiteIconFile(this.deps, context, input);
  }
}
