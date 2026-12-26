import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import type { MarketingFailure } from '../failures';
import type { MarketingDependencies } from '../marketing-dependencies';
import type { MarketOccasion } from '../../domain/occasion-list';
import { addOccasion, type OccasionInput } from '../occasion-flow';

/** `marketing.add-occasion`: an admin adds an occasion. */
export class AddOccasion extends UseCase<OccasionInput, MarketOccasion, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.add-occasion',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: OccasionInput) {
    return addOccasion(this.deps, context, input);
  }
}
