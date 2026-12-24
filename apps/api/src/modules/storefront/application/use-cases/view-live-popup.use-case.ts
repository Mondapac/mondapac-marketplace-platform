import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { LivePopup } from '../../contracts/storefront.facade';
import { livePopup } from '../live-popup';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * `storefront.view-live-popup`: the live version number of one popup, for engagement to count only
 * what buyers are shown (popup upgrade PR 2.1). Rule `anonymous`: only what buyers can be shown now;
 * a popup that is a draft, paused, over, archived, unknown or of another Market answers null, never
 * told apart. In-process only.
 */
export class ViewLivePopup extends UseCase<{ readonly id: string }, LivePopup | null, never> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-live-popup',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly id: string }) {
    return livePopup(this.deps, context, input);
  }
}
