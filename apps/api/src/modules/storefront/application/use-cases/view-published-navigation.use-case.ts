import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { type PublicFailure, type PublishedAnswer, viewPublishedNavigation } from '../public-flow';
import type { PublishedNavigationDependencies } from '../storefront-dependencies';

/** `storefront.view-published-navigation`: A buyer with no session reads the approved navigation (or the empty default), dead left menu links left out. */
export class ViewPublishedStorefrontNavigation extends UseCase<
  Record<string, never>,
  PublishedAnswer,
  PublicFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.view-published-navigation',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PublishedNavigationDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewPublishedNavigation(this.deps, context);
  }
}
