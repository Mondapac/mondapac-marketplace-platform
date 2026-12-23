import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  PublicSiteMenuMemory,
  viewPublicSiteMenus,
  type PublicSiteMenus,
  type PublicSiteMenusFailure,
} from '../site-menu/public-site-menu-flow';
import type { PublicSiteMenuDependencies } from '../storefront-dependencies';

interface Input {
  readonly language?: unknown;
}

/** `storefront.view-public-site-menus`: the left menu and the Browse menu the buyer site draws, with no session: what is published, only live links, each with its final address, the admin's labels in the asked language where reviewed. */
export class ViewPublicStorefrontSiteMenus extends UseCase<
  Input,
  PublicSiteMenus,
  PublicSiteMenusFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-public-site-menus',
    rule: { kind: 'anonymous' },
  };

  readonly #memory: PublicSiteMenuMemory;

  constructor(
    gate: UseCaseGate,
    private readonly deps: PublicSiteMenuDependencies,
  ) {
    super(gate);
    this.#memory = new PublicSiteMenuMemory(deps.clock);
  }

  protected handle(context: CallContext, input: Input) {
    return viewPublicSiteMenus(this.deps, this.#memory, context, input);
  }
}
