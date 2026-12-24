import { ok, type CallContext, type Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OrderSourceDependencies } from '../order-source-flow';

/**
 * `marketing.view-link-counting`: whether the Market counts campaign links, so the buyer site asks
 * for permission only where there is something to agree to (rule `anonymous`: Market config only).
 */
export class ViewLinkCounting extends UseCase<void, { readonly counting: boolean }, never> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.view-link-counting',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderSourceDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<{ readonly counting: boolean }, never>> {
    const settings = this.deps.policy.settings(context.market);
    return Promise.resolve(ok({ counting: settings?.campaignLinks === true }));
  }
}
