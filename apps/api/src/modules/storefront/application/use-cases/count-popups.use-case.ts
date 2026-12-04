import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_POPUP_READ } from '../../contracts/permissions';
import { countPopups } from '../popup-list-flow';
import type { PopupCounts, PopupListFailure } from '../popup-list-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

export type { PopupCounts };

/** `storefront.count-popups`: how many popups each view of the list holds (the tabs' counts). */
export class CountStorefrontPopups extends UseCase<
  { readonly query?: unknown },
  PopupCounts,
  PopupListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.count-popups',
    rule: { kind: 'permissions', allOf: [STOREFRONT_POPUP_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return countPopups(this.deps, context, input);
  }
}
