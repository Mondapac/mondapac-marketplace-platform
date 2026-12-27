import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import { REPORTING_TAX_REPORT_VIEW } from '../../contracts/permissions';
import { marketDayOf } from '../../domain/facts';
import type { OwnTaxReport } from '../../domain/own-tax-report';
import { resolveKpiPeriod, type KpiFailure, type KpiInput } from '../admin-kpi-flow';
import type { HighlightAnswer } from '../highlight-flow';
import { readOwnTax, taxReportRead, type TaxReportDependencies } from '../tax-report-flow';

export type OwnTaxAnswer = HighlightAnswer<OwnTaxReport>;

/** `signal`: aborted when the dashboard no longer waits. */
export interface OwnTaxHighlightInput extends KpiInput {
  readonly signal?: AbortSignal;
}

/**
 * `reporting.view-marketplace-own-tax` (tax section PR 2.3): the dashboard's highlight of Analytics > Tax,
 * the card "Mondapac's GST" on the dashboard's own days. The page's protected key and actor rule.
 */
export class ViewMarketplaceOwnTax extends UseCase<OwnTaxHighlightInput, OwnTaxAnswer, KpiFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-own-tax',
    rule: { kind: 'permissions', allOf: [REPORTING_TAX_REPORT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxReportDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: OwnTaxHighlightInput,
  ): Promise<Result<OwnTaxAnswer, KpiFailure>> {
    return taxReportRead(context, 'own-tax', async () => {
      if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
      const { zone, clock } = this.deps;
      const now = clock.now();
      const resolved = resolveKpiPeriod(this.deps, context, input.period, now);
      if (!resolved.ok) return resolved;
      const period = resolved.value;
      const currency = zone.currencyOf(context.market);
      const highlight = await readOwnTax(this.deps, context, {
        range: period.current,
        currency,
        today: marketDayOf(now, zone.zoneOf(context.market)),
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      });
      return ok({ period, currency, generatedAt: now, highlight });
    });
  }
}
