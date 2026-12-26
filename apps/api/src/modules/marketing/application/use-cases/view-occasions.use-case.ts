import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_VIEW } from '../../contracts/permissions';
import type { MarketingFailure } from '../failures';
import type { MarketingDependencies } from '../marketing-dependencies';
import { viewOccasions, type OccasionsPage } from '../occasion-flow';

export type { OccasionsPage } from '../occasion-flow';

type Input = { readonly year?: unknown };

/** `marketing.view-occasions`: the occasions of the Market with their days in one year. */
export class ViewOccasions extends UseCase<Input, OccasionsPage, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.view-occasions',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return viewOccasions(this.deps, context, input);
  }
}
