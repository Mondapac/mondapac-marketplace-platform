import type { CallContext, Id, IdGenerator, MarketContext, Result } from '@mondapac/shared-kernel';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import { TaxReportClosed } from '../../domain/audit';
import type { IdentifierIndexKey } from '../../domain/business-identifier';
import type { TaxRegistrationPeriod } from '../../domain/tax-registration';
import type { TaxReport, TaxReportClosing } from '../../domain/tax-report';
import type {
  AccessUnavailable,
  RequestThrottled,
  SellersUnavailable,
} from '../draft/draft-support';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { TaxProfileRepository } from '../ports/tax-profile.repository';
import type { TaxRegistrationStore } from '../ports/tax-registration.store';
import type { FieldProblem } from './tax-change-flow';
import { taxProfileAggregateId } from './tax-profile-events';
import { sameIndex } from './tax-standing';

// What the use cases of a seller's own report share (ADR-0073 decision 2.6; tax section PR 4.1). Every
// function runs in the open unit of its caller. Sending, matching and an admin's change hold the seller
// file's lock; taking back and turning down do not, and the version of the report decides who was first.

export type TaxReportFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'file.not-found' }
  /** No open report of this seller has this id. */
  | { readonly code: 'tax-report.not-open' }
  | { readonly code: 'tax-report.open-exists' }
  | { readonly code: 'tax-report.too-many' }
  | { readonly code: 'tax.registration-unchanged' }
  | { readonly code: 'conflict.stale' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | RequestThrottled
  | AccessUnavailable
  | SellersUnavailable;

export const openReportOf = async (
  store: TaxRegistrationStore,
  market: MarketContext,
  sellerId: Id<'Seller'>,
): Promise<TaxReport | null> => {
  const report = await store.latestReport(market, sellerId);
  return report?.status === 'open' ? report : null;
};

/** Ends an open report and says so in the audit log; false when another unit was first. */
export async function endReport(
  deps: { readonly taxRecords: TaxRegistrationStore; readonly audit: AuditWriter },
  context: CallContext,
  report: TaxReport,
  closing: TaxReportClosing,
  at: Temporal.Instant,
  periodId: Id<'TaxRegistrationPeriod'> | null = null,
): Promise<boolean> {
  if (!(await deps.taxRecords.closeReport(context.market, report, closing, at))) return false;
  await deps.audit.record(
    context,
    TaxReportClosed.entry(report.sellerId, {
      after: {
        reportId: report.id,
        registered: report.registered,
        outcome: closing.status,
        refusal: closing.refusal,
        periodId,
      },
    }),
  );
  return true;
}

export interface MatchReportDependencies {
  readonly taxRecords: TaxRegistrationStore;
  readonly taxProfiles: TaxProfileRepository;
  readonly revisions: BusinessFileRevisionRepository;
  readonly audit: AuditWriter;
  readonly outbox: OutboxWriter;
  readonly ids: IdGenerator;
}

/**
 * The register has just answered about `index`: an open report that says the same takes effect. A
 * changed answer becomes a new period from this moment, never from an earlier day: what a past day
 * means for the orders placed since is an admin's decision (ADR-0073 decision 2.7), and the admin card
 * keeps showing the earlier day ({@link earlierStartOf}). The standing of the
 * period is written by the check itself, right after. Any other report stays open for an admin, also
 * when the periods do not allow the change. False: another unit wrote first.
 */
export async function applyMatchedReport(
  deps: MatchReportDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
  index: IdentifierIndexKey,
  register: boolean | null,
  now: Temporal.Instant,
): Promise<boolean> {
  const { market } = context;
  if (register === null) return true;
  const report = await openReportOf(deps.taxRecords, market, sellerId);
  if (report === null || report.registered !== register) return true;
  const approved = await deps.revisions.findApproved(market, sellerId);
  // The register was asked about another number than the approved one.
  if (approved === null || !sameIndex(approved.identifierIndex, index)) return true;
  const profile = await deps.taxProfiles.findBySellerId(market, sellerId);
  // A seller approved without an answer gets its first period from an admin, with evidence (2.6).
  if (profile === null || profile.periods.length === 0) return true;
  let periodId: Id<'TaxRegistrationPeriod'> | null = null;
  if (profile.asOf(now)?.registeredForIndirectTax !== report.registered) {
    const amended = profile.amend({
      kind: 'change',
      periodId: deps.ids.next<'TaxRegistrationPeriod'>(),
      targetPeriodId: null,
      registeredForIndirectTax: report.registered,
      effectiveFromLocal: null,
      zone: report.zone,
      accountId: report.accountId,
      recordedBy: 'seller',
      now,
    });
    if (!amended.ok) return true;
    if (!(await deps.taxProfiles.save(market, profile))) return false;
    await deps.outbox.append(context, profile.pendingEventsOf(taxProfileAggregateId(sellerId)));
    periodId = amended.value.id;
  }
  return endReport(deps, context, report, { status: 'matched', refusal: null }, now, periodId);
}

/**
 * The matched report whose day is before the period the register's answer started: nobody has decided about
 * the days between. Null once an admin recorded the period in force, or when the days agree.
 */
export function earlierStartOf(
  report: TaxReport | null,
  period: TaxRegistrationPeriod | null,
): TaxReport | null {
  return report?.status === 'matched' &&
    report.effectiveFromLocal !== null &&
    period !== null &&
    period.recordedBy.kind === 'seller' &&
    period.registeredForIndirectTax === report.registered &&
    Temporal.PlainDate.compare(report.effectiveFromLocal, period.effectiveFromLocal) < 0
    ? report
    : null;
}

/** A closed body: an object with no other key than `keys`. */
export function closedBody(
  body: unknown,
  keys: readonly string[],
): Result<Readonly<Record<string, unknown>>, readonly FieldProblem[]> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return err([{ path: '', code: 'type' }]);
  }
  const unknown = Object.keys(body)
    .filter((key) => !keys.includes(key))
    .sort();
  return unknown.length === 0
    ? ok(body as Readonly<Record<string, unknown>>)
    : err(unknown.map((key) => ({ path: key.slice(0, 64), code: 'unknown-field' })));
}

/** The report a body names: its id and the version the page read. */
export function namedReport(
  raw: Readonly<Record<string, unknown>>,
): Result<{ readonly reportId: string; readonly version: number }, readonly FieldProblem[]> {
  const { reportId, version } = raw;
  const fields: FieldProblem[] = [];
  if (typeof reportId !== 'string' || reportId === '') {
    fields.push({ path: 'reportId', code: 'required' });
  }
  if (!Number.isSafeInteger(version) || (version as number) < 1) {
    fields.push({ path: 'version', code: 'required' });
  }
  return fields.length > 0
    ? err(fields)
    : ok({ reportId: reportId as string, version: version as number });
}
