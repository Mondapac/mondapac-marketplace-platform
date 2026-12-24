import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ORDERING_ORDER_VIEW } from '../../../ordering';
import { viewersWhoPaidOf, type ViewersWhoPaidHighlight } from '../../domain/highlights';
import type { KpiFailure, KpiInput } from '../admin-kpi-flow';
import { readHighlight, type HighlightAnswer } from '../highlight-flow';
import type { ShoppingFunnelDependencies } from './view-marketplace-shopping-funnel.use-case';

export type ViewersWhoPaidAnswer = HighlightAnswer<ViewersWhoPaidHighlight>;

/**
 * `reporting.view-marketplace-viewers-who-paid` (analytics section, PR 1): the paid
 * customer-days ÷ the viewed ones of the shopping funnel, with the funnel's own minimums. A rate,
 * never a person.
 */
export class ViewMarketplaceViewersWhoPaid extends UseCase<
  KpiInput,
  ViewersWhoPaidAnswer,
  KpiFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-viewers-who-paid',
    rule: { kind: 'permissions', allOf: [ORDERING_ORDER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ShoppingFunnelDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: KpiInput,
  ): Promise<Result<ViewersWhoPaidAnswer, KpiFailure>> {
    const { market } = context;
    return readHighlight('viewers-who-paid', this.deps, context, input, async (period) => {
      const [now, before] = await Promise.all([
        this.deps.store.days(market, period.current),
        this.deps.store.days(market, period.previous),
      ]);
      return viewersWhoPaidOf(now, before);
    });
  }
}
