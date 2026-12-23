import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  PublicMenuMemory,
  viewPublicMegaMenu,
  type PublicMegaMenuFailure,
  type PublicMegaMenuView,
} from '../mega-menu/public-mega-menu-flow';
import type { PublicMegaMenuDependencies } from '../storefront-dependencies';

interface Input {
  readonly path?: unknown;
  readonly language?: unknown;
}

/** `storefront.view-public-mega-menu`: the mega menu the buyer site draws on one page, with no session: the page's own choice or the default, only live links, each with its final address, texts in the asked language where reviewed. */
export class ViewPublicStorefrontMegaMenu extends UseCase<
  Input,
  PublicMegaMenuView,
  PublicMegaMenuFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-public-mega-menu',
    rule: { kind: 'anonymous' },
  };

  readonly #memory: PublicMenuMemory;

  constructor(
    gate: UseCaseGate,
    private readonly deps: PublicMegaMenuDependencies,
  ) {
    super(gate);
    this.#memory = new PublicMenuMemory(deps.clock);
  }

  protected handle(context: CallContext, input: Input) {
    return viewPublicMegaMenu(this.deps, this.#memory, context, input);
  }
}
