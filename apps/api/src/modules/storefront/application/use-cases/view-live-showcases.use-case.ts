import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { liveShowcases, type LiveShowcase } from '../live-showcases-flow';
import type { StorefrontDependencies } from '../storefront-dependencies';

/**
 * `storefront.view-live-showcases`: the live versions of up to 8 showcases, for search to build
 * the buyer answer of `GET search/showcases` (rule `anonymous`: only what buyers are shown now; a
 * showcase that is not live is left out, never told apart), with the Reviewed translations of
 * their own texts in the buyer's language when one is asked. In-process only.
 */
export class ViewLiveShowcases extends UseCase<
  { readonly ids: readonly string[]; readonly language?: string },
  readonly LiveShowcase[],
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-live-showcases',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StorefrontDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly ids: readonly string[]; readonly language?: string },
  ) {
    return liveShowcases(this.deps, context, input);
  }
}

export type { LiveShowcase } from '../live-showcases-flow';
