import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { LegalPageVersion } from '../../../legal';
import { legalPageVersion } from '../legal-page-version-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * `storefront.view-legal-page-version`: which version of a legal page people read now, for the
 * acceptance legal records (VER-11). Rule `anonymous`: the public page route already shows the
 * content. In-process only, through legal's registry.
 */
export class ViewLegalPageVersion extends UseCase<
  { readonly key: string },
  LegalPageVersion | null
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-legal-page-version',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly key: string }) {
    return legalPageVersion(this.deps, context, input);
  }
}
