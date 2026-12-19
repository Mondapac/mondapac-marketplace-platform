import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_FOOTER_READ } from '../../contracts/permissions';
import { viewFooter, type FooterFailure, type FooterAdminView } from '../footer/footer-flow';
import type { FooterDependencies } from '../storefront-dependencies';

/** `storefront.view-footer`: The footer for CMS › Footer: the draft (or the built-in footer), what buyers see, each link's status, blocked-word warnings and the published versions. Key `storefront.footer.read`. */
export class ViewStorefrontFooter extends UseCase<void, FooterAdminView, FooterFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-footer',
    rule: { kind: 'permissions', allOf: [STOREFRONT_FOOTER_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FooterDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewFooter(this.deps, context);
  }
}
export type { FooterAdminView } from '../footer/footer-flow';
