import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_VIEW } from '../../contracts/permissions';
import { readCalendar, type MarketingCalendar } from '../calendar-flow';
import type { MarketingFailure } from '../failures';
import type { MarketingDependencies } from '../marketing-dependencies';

export type { MarketingCalendar } from '../calendar-flow';

type Input = { readonly from?: unknown; readonly to?: unknown };

/** `marketing.view-marketing-calendar`: the campaigns and occasions between two days of the Market. */
export class ViewMarketingCalendar extends UseCase<Input, MarketingCalendar, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.view-marketing-calendar',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return readCalendar(this.deps, context, input);
  }
}
