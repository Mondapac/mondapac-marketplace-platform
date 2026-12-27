import { Temporal, err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_BUSINESS_IDENTITY_EDIT } from '../../contracts/permissions';
import { TaxReportSent } from '../../domain/audit';
import { SAVE_LIMITS } from '../../domain/rate-limits';
import { standingFor, standingStateOf } from '../../domain/tax-registration-standing';
import { TAX_REPORTS_PER_DAY, checkTaxReport, type TaxReport } from '../../domain/tax-report';
import { reserveRateLimits, sellerActorOf } from '../draft/draft-support';
import { isActingAs } from '../service-areas/area-editor';
import { reserveMarketBudget } from '../register/register-lookup';
import {
  askAboutTarget,
  lockedFile,
  openTarget,
  relookupTargetOf,
  type RegisterRelookupDependencies,
} from '../register/register-relookup';
import { logOutcome, taxSubjectOf, taxUnavailable } from '../tax-registration/tax-change-flow';
import {
  closedBody,
  openReportOf,
  type TaxReportFailure,
} from '../tax-registration/tax-report-flow';
import { ownReportView, type OwnTaxReportView } from './own-tax-registration-read.use-case';

export type { TaxReportFailure };

const DATE_CODES: Readonly<Record<string, string>> = {
  'tax.effective-from-required': 'required',
  'tax.effective-from-unexpected': 'unexpected',
  'tax.effective-from-range': 'range',
  'tax.effective-from-future': 'future',
};

const invalid = (path: string, code: string): TaxReportFailure => ({
  code: 'validation.failed',
  fields: [{ path, code }],
});

function parseReport(
  body: unknown,
): Result<
  { readonly registered: boolean; readonly effectiveFrom: Temporal.PlainDate | null },
  TaxReportFailure
> {
  const raw = closedBody(body, ['registered', 'effectiveFrom']);
  if (!raw.ok) return err({ code: 'validation.failed', fields: raw.error });
  const { registered, effectiveFrom } = raw.value;
  if (typeof registered !== 'boolean') return err(invalid('registered', 'required'));
  if (effectiveFrom === undefined || effectiveFrom === null) {
    return ok({ registered, effectiveFrom: null });
  }
  if (typeof effectiveFrom !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) {
    return err(invalid('effectiveFrom', 'format'));
  }
  try {
    const day = Temporal.PlainDate.from(effectiveFrom, { overflow: 'reject' });
    return ok({ registered, effectiveFrom: day });
  } catch {
    return err(invalid('effectiveFrom', 'format'));
  }
}

/**
 * `sellers.own-tax-report-create` (ADR-0073 decision 2.6; tax section PR 4.1): the Seller Owner reports
 * that its registration changed, or that the answer in force is right although the register differs.
 * Rule `permissions [sellers.business-identity.edit]`, approved sellers only; the seller is the actor's.
 * One unit stores the report with its audit row: one open report at a time, three in 24 hours. Then
 * the register is asked once, inside the Market's daily budget; only when it gives the same answer does the
 * report take effect ({@link applyMatchedReport}). Without a register, or without its answer, the report waits
 * for an admin, and it stands whatever becomes of that call.
 */
export class OwnTaxReportCreate extends UseCase<
  { readonly body?: unknown },
  OwnTaxReportView,
  TaxReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.own-tax-report-create',
    rule: { kind: 'permissions', allOf: [SELLERS_BUSINESS_IDENTITY_EDIT.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RegisterRelookupDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly body?: unknown },
  ): Promise<Result<OwnTaxReportView, TaxReportFailure>> {
    const result = await this.report(context, input?.body);
    logOutcome(context, 'sellers.own-tax-report-create', result);
    return result;
  }

  private async report(
    context: CallContext,
    body: unknown,
  ): Promise<Result<OwnTaxReportView, TaxReportFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null || isActingAs(context.actor)) return err({ code: 'access.denied' });
    const { sellerId, accountId } = owner;
    const reserved = await reserveRateLimits(this.deps, context, SAVE_LIMITS, accountId);
    if (!reserved.ok) return reserved;
    const parsed = parseReport(body);
    if (!parsed.ok) return parsed;
    try {
      const sent = await this.deps.unitOfWork.run<TaxReport, TaxReportFailure>(context.market, () =>
        this.store(context, sellerId, accountId, parsed.value),
      );
      if (!sent.ok) return sent;
      await this.askRegister(context, sellerId, accountId);
      return ok(ownReportView((await this.reread(context, sellerId)) ?? sent.value));
    } catch (error) {
      return taxUnavailable(context, 'report-failed', error);
    }
  }

  /** What became of the report; null when that cannot be read: it is stored all the same. */
  private async reread({ market }: CallContext, sellerId: Id<'Seller'>): Promise<TaxReport | null> {
    try {
      const read = await this.deps.unitOfWork.run(
        market,
        async () => ok(await this.deps.taxRecords.latestReport(market, sellerId)),
        { readOnly: true },
      );
      return read.ok ? read.value : null;
    } catch {
      return null;
    }
  }

  private async store(
    context: CallContext,
    sellerId: Id<'Seller'>,
    accountId: Id<'Account'>,
    answer: { readonly registered: boolean; readonly effectiveFrom: Temporal.PlainDate | null },
  ): Promise<Result<TaxReport, TaxReportFailure>> {
    const { market } = context;
    const { taxRecords, audit, ids, clock } = this.deps;
    if ((await lockedFile(this.deps, market, sellerId)) === null) {
      return err({ code: 'conflict.stale' });
    }
    const subject = await taxSubjectOf(this.deps, market, sellerId);
    if (subject === null || subject.approved === null) return err({ code: 'file.not-found' });
    const { approved, profile } = subject;
    if ((await openReportOf(taxRecords, market, sellerId)) !== null) {
      return err({ code: 'tax-report.open-exists' });
    }
    const now = clock.now();
    const made = await taxRecords.reportsSince(market, sellerId, now.subtract({ hours: 24 }));
    if (made >= TAX_REPORTS_PER_DAY) return err({ code: 'tax-report.too-many' });
    const period = profile.asOf(now);
    const index = approved.identifierIndex;
    const standing =
      period === null || index === null
        ? null
        : standingFor(await taxRecords.standing(market, sellerId, period.id), period.id, index);
    const zone = approved.operatingTimezone;
    const allowed = checkTaxReport(
      answer,
      period === null
        ? null
        : {
            registered: period.registeredForIndirectTax,
            settled: standing !== null && standingStateOf(standing) === 'settled',
          },
      now,
      zone,
    );
    if (!allowed.ok) {
      const { code } = allowed.error;
      return code === 'tax.registration-unchanged'
        ? err({ code })
        : err(invalid('effectiveFrom', DATE_CODES[code] ?? 'format'));
    }
    const report: TaxReport = {
      id: ids.next<'TaxReport'>(),
      sellerId,
      registered: answer.registered,
      effectiveFromLocal: answer.effectiveFrom,
      zone,
      accountId,
      createdAt: now,
      status: 'open',
      refusal: null,
      closedAt: null,
      version: 1,
    };
    await taxRecords.addReport(market, report);
    await audit.record(
      context,
      TaxReportSent.entry(sellerId, {
        after: { reportId: report.id, registered: report.registered },
      }),
    );
    return ok(report);
  }

  /** One question to the register. Whatever goes wrong, the report is stored and an admin sees it. */
  private async askRegister(
    context: CallContext,
    sellerId: Id<'Seller'>,
    accountId: Id<'Account'>,
  ): Promise<void> {
    const target = await relookupTargetOf(this.deps, context, sellerId, 'approved');
    if (!target.ok) return;
    const opened = await openTarget(this.deps, context, target.value, {
      kind: 'seller',
      accountId,
    });
    if (!opened.ok) return;
    const { settings } = target.value.plan;
    const budget = await reserveMarketBudget(this.deps, context, settings);
    if (!budget.ok || !budget.value.allowed) return;
    const asked = await askAboutTarget(this.deps, context, opened.value);
    logOutcome(context, 'sellers.own-tax-report-create.register', asked);
  }
}
