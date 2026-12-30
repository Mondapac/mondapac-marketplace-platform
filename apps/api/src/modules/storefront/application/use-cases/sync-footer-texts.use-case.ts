import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  syncFooterTexts,
  type FooterTextsFailure,
  type FooterTextsOutcome,
} from '../footer/footer-flow';
import type { FooterDependencies } from '../storefront-dependencies';

/** `storefront.sync-footer-texts`: After the footer is published, and hourly for the default footer of a Market that published none, the visible texts become translatable texts of the languages module (`page.footer.*`). Re-reads the published footer, so a late or repeated delivery converges. Rule `system` (storefront's subscriber and job). */
export class SyncStorefrontFooterTexts extends UseCase<
  void,
  FooterTextsOutcome,
  FooterTextsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.sync-footer-texts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FooterDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return syncFooterTexts(this.deps, context);
  }
}
