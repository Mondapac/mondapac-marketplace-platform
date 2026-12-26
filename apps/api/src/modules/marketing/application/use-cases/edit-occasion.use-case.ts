import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import type { MarketingFailure } from '../failures';
import type { MarketingDependencies } from '../marketing-dependencies';
import type { MarketOccasion } from '../../domain/occasion-list';
import { editOccasion, type OccasionInput, type OccasionTarget } from '../occasion-flow';

type Input = OccasionTarget & OccasionInput;

/** `marketing.edit-occasion`: an admin changes an occasion, or hides or shows it. */
export class EditOccasion extends UseCase<Input, MarketOccasion, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.edit-occasion',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return editOccasion(this.deps, context, input);
  }
}
