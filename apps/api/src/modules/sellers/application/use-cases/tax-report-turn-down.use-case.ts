import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLERS_TAX_REGISTRATION_MANAGE } from '../../contracts/permissions';
import { TAX_REPORT_REFUSALS } from '../../domain/tax-report';
import type { TaxRegistrationStore } from '../ports/tax-registration.store';
import { adminOnSeller, logOutcome, taxUnavailable } from '../tax-registration/tax-change-flow';
import {
  closedBody,
  endReport,
  namedReport,
  openReportOf,
  type TaxReportFailure,
} from '../tax-registration/tax-report-flow';

export interface TaxReportTurnDownInput {
  readonly sellerId?: unknown;
  readonly body?: unknown;
}

export interface TaxReportTurnDownDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly taxRecords: TaxRegistrationStore;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

/**
 * `sellers.tax-report-turn-down` (tax section PR 4.1): an admin turns a seller's open report down, for a
 * reason from a closed list the seller reads in its panel. Rule
 * `permissions [sellers.tax-registration.manage]`, an admin session, never acting as a seller. No
 * two-step code: nothing about the registration changes, and the seller may report again.
 */
export class TaxReportTurnDown extends UseCase<TaxReportTurnDownInput, void, TaxReportFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.tax-report-turn-down',
    rule: { kind: 'permissions', allOf: [SELLERS_TAX_REGISTRATION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxReportTurnDownDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: TaxReportTurnDownInput,
  ): Promise<Result<void, TaxReportFailure>> {
    const result = await this.turnDown(context, input ?? {});
    logOutcome(context, 'sellers.tax-report-turn-down', result);
    return result;
  }

  private async turnDown(
    context: CallContext,
    input: TaxReportTurnDownInput,
  ): Promise<Result<void, TaxReportFailure>> {
    const who = adminOnSeller(context, input.sellerId);
    if (!who.ok) return who;
    const raw = closedBody(input.body, ['reportId', 'version', 'refusal']);
    const named = raw.ok ? namedReport(raw.value) : raw;
    if (!raw.ok || !named.ok) {
      return err({ code: 'validation.failed', fields: named.ok ? [] : named.error });
    }
    const refusal = TAX_REPORT_REFUSALS.find((known) => known === raw.value['refusal']);
    if (refusal === undefined) {
      return err({ code: 'validation.failed', fields: [{ path: 'refusal', code: 'required' }] });
    }
    const { reportId, version } = named.value;
    const { market } = context;
    try {
      return await this.deps.unitOfWork.run<void, TaxReportFailure>(market, async () => {
        const open = await openReportOf(this.deps.taxRecords, market, who.value.sellerId);
        if (open === null || open.id !== reportId) return err({ code: 'tax-report.not-open' });
        const closing = { status: 'turned-down', refusal } as const;
        return open.version === version &&
          (await endReport(this.deps, context, open, closing, this.deps.clock.now()))
          ? ok(undefined)
          : err({ code: 'conflict.stale' });
      });
    } catch (error) {
      return taxUnavailable(context, 'turn-down-failed', error);
    }
  }
}
