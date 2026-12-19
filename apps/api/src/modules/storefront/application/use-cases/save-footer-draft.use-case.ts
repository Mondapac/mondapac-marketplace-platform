import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_FOOTER_EDIT } from '../../contracts/permissions';
import { saveFooterDraft, type FooterFailure, type FooterAdminView } from '../footer/footer-flow';
import type { FooterDependencies } from '../storefront-dependencies';

/** `storefront.save-footer-draft`: An editor saves the whole footer document as the draft; buyers see nothing until it is published. Key `storefront.footer.edit`. Insert-only versions: a stale `expectedVersion` is a conflict. Audited. */
export class SaveStorefrontFooterDraft extends UseCase<unknown, FooterAdminView, FooterFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.save-footer-draft',
    rule: { kind: 'permissions', allOf: [STOREFRONT_FOOTER_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FooterDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: unknown) {
    return saveFooterDraft(this.deps, context, input);
  }
}
