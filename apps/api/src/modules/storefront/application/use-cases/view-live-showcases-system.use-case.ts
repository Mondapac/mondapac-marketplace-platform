import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { liveShowcases, type LiveShowcase } from '../live-showcases-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * `storefront.view-live-showcases-system`: `liveShowcases` for the system actor (the `anonymous`
 * rule never admits it). Same read, same answer. In-process only.
 */
export class ViewLiveShowcasesSystem extends UseCase<
  { readonly ids: readonly string[] },
  readonly LiveShowcase[],
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-live-showcases-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly ids: readonly string[] }) {
    return liveShowcases(this.deps, context, input);
  }
}
