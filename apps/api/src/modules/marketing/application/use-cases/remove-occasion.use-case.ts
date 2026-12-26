import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import type { MarketingFailure } from '../failures';
import type { MarketingDependencies } from '../marketing-dependencies';
import { removeOccasion, type OccasionTarget } from '../occasion-flow';

/** `marketing.remove-occasion`: an occasion no campaign has is taken off the list. */
export class RemoveOccasion extends UseCase<
  OccasionTarget,
  { readonly key: string },
  MarketingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.remove-occasion',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: OccasionTarget) {
    return removeOccasion(this.deps, context, input);
  }
}
