import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { MARKETING_CAMPAIGN_VIEW } from '../../contracts/permissions';
import { exportCampaignList } from '../campaign-list-flow';
import type { MarketingFailure } from '../failures';
import type { MarketingDependencies } from '../marketing-dependencies';

type Input = { readonly query?: unknown };

/** `marketing.export-campaigns`: the Campaigns list as a CSV or XLSX file (at most 10,000 rows). */
export class ExportCampaigns extends UseCase<Input, ExportFile, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.export-campaigns',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return exportCampaignList(this.deps, context, input);
  }
}
