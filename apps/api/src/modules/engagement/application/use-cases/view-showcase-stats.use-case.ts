import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_SHOWCASE_READ } from '../../../storefront';
import {
  viewShowcaseStats,
  type ShowcaseCountDependencies,
  type ShowcaseCountFailure,
  type ShowcaseStatsView,
} from '../showcase-count-flow';

export type { ShowcaseStatsView };

/**
 * `engagement.view-showcase-stats`: an admin reads how often each of up to 100 showcases was shown
 * and clicked, per UTC day (needs storefront's `storefront.showcase.read`, the key that opens CMS >
 * Showcases). Aggregate numbers only; nothing about who saw or clicked is kept.
 */
export class ViewShowcaseStats extends UseCase<
  { readonly query: Readonly<Record<string, unknown>> },
  ShowcaseStatsView,
  ShowcaseCountFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'engagement.view-showcase-stats',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SHOWCASE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ShowcaseCountDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly query: Readonly<Record<string, unknown>> },
  ) {
    return viewShowcaseStats(this.deps, context, input);
  }
}
