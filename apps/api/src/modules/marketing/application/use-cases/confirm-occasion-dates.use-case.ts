import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import { confirmOccasionDates } from '../calendar-flow';
import type { MarketingFailure } from '../failures';
import type { MarketingDependencies } from '../marketing-dependencies';
import type { OccasionDatesRecord } from '../ports/occasion-dates.repository';

export type { OccasionDatesRecord } from '../ports/occasion-dates.repository';

type Input = {
  readonly key?: unknown;
  readonly year?: unknown;
  readonly startsOn?: unknown;
  readonly endsOn?: unknown;
};

/** `marketing.confirm-occasion-dates`: an admin confirms the dates of an occasion in one year. */
export class ConfirmOccasionDates extends UseCase<Input, OccasionDatesRecord, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.confirm-occasion-dates',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return confirmOccasionDates(this.deps, context, input);
  }
}
