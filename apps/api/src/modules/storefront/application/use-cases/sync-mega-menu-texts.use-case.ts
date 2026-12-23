import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  syncMegaMenuTexts,
  type MegaMenuTextsFailure,
  type MegaMenuTextsOutcome,
} from '../mega-menu/public-mega-menu-flow';
import type { PublicMegaMenuDependencies } from '../storefront-dependencies';

/** `storefront.sync-mega-menu-texts`: after a mega menu is published or archived, its published texts become translatable texts of the languages module (`page.m-<menu id>.*`), none once archived. Re-reads the menu, so a late or repeated delivery converges. Rule `system` (storefront's subscriber). */
export class SyncStorefrontMegaMenuTexts extends UseCase<
  { readonly menuId: unknown },
  MegaMenuTextsOutcome,
  MegaMenuTextsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.sync-mega-menu-texts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PublicMegaMenuDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly menuId: unknown }) {
    return syncMegaMenuTexts(this.deps, context, input);
  }
}
