import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_CAMPAIGN_MANAGE } from '../../contracts/permissions';
import type { CampaignLinkRecord } from '../../domain/campaign-link';
import { editCampaignLink, type CampaignLinkDependencies } from '../campaign-link-flow';
import type { MarketingFailure } from '../failures';

type Input = {
  readonly linkId?: unknown;
  readonly expectedVersion?: unknown;
  readonly label?: unknown;
  readonly path?: unknown;
  readonly active?: unknown;
};

/** `marketing.edit-campaign-link`: its name, its page and whether it counts. */
export class EditCampaignLink extends UseCase<Input, CampaignLinkRecord, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.edit-campaign-link',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignLinkDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return editCampaignLink(this.deps, context, input);
  }
}
