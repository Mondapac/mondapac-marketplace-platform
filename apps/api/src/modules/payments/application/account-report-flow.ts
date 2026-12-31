import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  isActingAs,
  isPlatformAdminActor,
  type AccessDenied,
  type StepUpProofConsumer,
} from '../../../platform/authz';
import { PAYMENTS_PAYOUT_ACCOUNT_REPORT_MANAGE } from '../contracts/permissions';
import {
  PayoutChangeReported,
  PayoutChangeReportResolved,
  PayoutChangeReportWithdrawn,
} from '../domain/audit';
import { PayoutAccountChangeReportedEvent, PayoutAccountReportNotedEvent } from '../domain/events';
import {
  governingReport,
  isReportResolution,
  reportPauseEnd,
  type ReportChannel,
  type ReportNews,
  type ReportResolution,
} from '../domain/payout-account-report';
import { isCoolingOff, laterOf } from '../domain/payout-change';
import {
  viewConnectedAccount,
  type AdminAccountFailure,
  type AdminAccountViewDependencies,
  type ConnectedAccountDetail,
} from './admin-account-flow';
import {
  confirmOwner,
  sellerIdOf,
  viewPayoutAccount,
  type PayoutAccountFailure,
  type PayoutAccountView,
} from './connect-flow';
import type { PaymentsDependencies } from './payments-dependencies';
import { isOfReplacedAccount } from '../domain/connected-account';
import type { ConnectedAccountRecord } from './ports/connected-account-store';
import type { PayoutAccountReport } from './ports/payout-account-report-store';

// "This wasn't me" (condition HP-2; design payments.md 4.6 item 4). A report stops the transfers to the
// seller at once (`instructTransfer`), keeps Stripe's payouts paused for up to 14 days from the change,
// and makes commission-payouts hold the seller's payouts. It only ever stops money. Letting go takes
// two people: the owner withdraws in the panel, then an admin settles the report.

/** The two bodies of the seller's routes: the change, and a current two-step code. */
export interface SellerReportInput {
  readonly changeId?: unknown;
  readonly code?: unknown;
}

export interface AdminReportInput {
  readonly sellerId?: unknown;
  readonly changeId?: unknown;
}

export interface ResolveReportInput extends AdminReportInput {
  readonly resolution?: unknown;
}

export type NotFound = { readonly code: 'payments.payout-account.change-not-found' };

/** The change was said to be somebody else's before, and that report was withdrawn or settled. */
export type AlreadyReported = { readonly code: 'payments.payout-account.already-reported' };

export type SellerReportFailure =
  | PayoutAccountFailure
  | AlreadyReported
  /** No such change of this seller, or nothing was reported about it. */
  | NotFound
  /** Support made the report, or an admin has settled it: the panel cannot take it back. */
  | { readonly code: 'payments.payout-account.report-not-withdrawable' };

export type AdminReportFailure =
  | AdminAccountFailure
  | AlreadyReported
  | AccessDenied
  | NotFound
  /** `owner-confirmed` before the owner withdrew, or for a report that support made. */
  | { readonly code: 'payments.payout-account.report-not-withdrawn' }
  /** `account-closed` while the account is not closed at Stripe. */
  | { readonly code: 'payments.payout-account.not-closed' }
  /** An admin has settled it already. */
  | { readonly code: 'payments.payout-account.report-settled' }
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
      /** What the code must be given for. */
      readonly subject: string;
    };

export interface AdminReportDependencies extends AdminAccountViewDependencies {
  readonly stepUp: StepUpProofConsumer;
}

const NOT_FOUND: NotFound = { code: 'payments.payout-account.change-not-found' };

const ALREADY_REPORTED: AlreadyReported = { code: 'payments.payout-account.already-reported' };

const idOf = <K extends string>(value: unknown): Id<K> | null => {
  const parsed = typeof value === 'string' ? parseId<K>(value) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
};

/** What a two-step code of an admin is given for: one change and one step. */
export const reportSubject = (changeId: string, step: 'report' | ReportResolution): string =>
  `${changeId}:${step}`;

/** An admin's code, spent in the open unit. */
async function spendProof(
  deps: AdminReportDependencies,
  context: CallContext,
  subject: string,
): Promise<Result<undefined, AdminReportFailure>> {
  const spent = await deps.stepUp.consume(
    context,
    PAYMENTS_PAYOUT_ACCOUNT_REPORT_MANAGE.key,
    subject,
  );
  if (spent.ok) return ok(undefined);
  const { error } = spent;
  if (
    error.code === 'second-factor.required' ||
    error.code === 'second-factor.enrolment-required'
  ) {
    return err({ code: error.code, actionKey: error.actionKey, subject });
  }
  return err({
    code: error.code === 'access.unavailable' ? 'access.unavailable' : 'access.denied',
  });
}

/** The change's reports: at most one of the owner and one of support. */
const reportsOf = (
  deps: PaymentsDependencies,
  context: CallContext,
  sellerId: string,
  changeId: string,
): Promise<readonly PayoutAccountReport[]> =>
  deps.reports.ofChanges(context.market, sellerId, [changeId]);

/** Each piece of news has its own version, so each is told at most once per report. */
const NEWS_VERSION: Readonly<Record<ReportNews, number>> = {
  withdrawn: 2,
  'pause-ended': 3,
  'pause-ending': 4,
  'no-pause': 5,
};

/**
 * A second report over the same way counts for nothing once the first was withdrawn or settled, and
 * saying "reported" would be untrue: the owner calls support, whose own report stands beside it. While
 * the first is open the answer stays the same.
 */
async function reportedBefore(
  deps: PaymentsDependencies,
  context: CallContext,
  sellerId: string,
  changeId: string,
  channel: ReportChannel,
): Promise<boolean> {
  const reports = await reportsOf(deps, context, sellerId, changeId);
  return reports.some(
    (report) =>
      report.channel === channel && (report.withdrawnAt !== null || report.resolvedAt !== null),
  );
}

/** Tells the admins about an open report, through notifications. */
export async function noteReport(
  deps: PaymentsDependencies,
  context: CallContext,
  report: { readonly id: string; readonly sellerId: string },
  news: ReportNews,
  at: Temporal.Instant,
): Promise<void> {
  const reportId = report.id as Id<'PayoutAccountReport'>;
  await deps.outbox.append(context, [
    PayoutAccountReportNotedEvent.record({
      aggregateId: reportId,
      aggregateVersion: NEWS_VERSION[news],
      occurredAt: at,
      payload: { reportId, sellerId: report.sellerId as Id<'Seller'>, news },
    }),
  ]);
}

/**
 * Stores the report in the open unit, under the account's row lock (the one a transfer reserves under).
 * A repeated report keeps the first one of its channel. Support's stands beside the owner's, also after
 * that one was withdrawn or settled: whoever holds the panel can never use it up. The pause only ever grows: to 14 days
 * from the change, and it is written to Stripe anew, because a write that ends the last pause may be on
 * its way.
 */
async function placeReport(
  deps: PaymentsDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
  changeId: Id<'PayoutChange'>,
  channel: ReportChannel,
  by: string,
): Promise<Result<undefined, NotFound | AlreadyReported>> {
  const { market } = context;
  const at = deps.clock.now();
  const account = await deps.accounts.lockForTransfer(market, sellerId, at);
  const change = await deps.reports.changeOf(market, sellerId, changeId);
  if (account === null || change === null) return err(NOT_FOUND);
  const reportId = deps.ids.next<'PayoutAccountReport'>();
  const stored = await deps.reports.insert(market, {
    id: reportId,
    changeId,
    sellerId,
    channel,
    reportedBy: by,
    reportedAt: at,
  });
  if (!stored) {
    return (await reportedBefore(deps, context, sellerId, changeId, channel))
      ? err(ALREADY_REPORTED)
      : ok(undefined);
  }
  const from = account.payoutsPausedUntil;
  const until = reportPauseEnd(change.detectedAt);
  if (isCoolingOff(until, at) && !isCoolingOff(from, until)) {
    if (!(await deps.accounts.movePause(market, sellerId, from, until, at))) {
      throw new Error('payments: a locked account moved');
    }
    await deps.accounts.markRepause(market, sellerId, at);
  }
  await deps.audit.record(
    context,
    PayoutChangeReported.entry(sellerId, { after: { reportId, changeId, channel } }),
  );
  await deps.outbox.append(context, [
    PayoutAccountChangeReportedEvent.record({
      aggregateId: reportId,
      aggregateVersion: 1,
      occurredAt: at,
      payload: { reportId, sellerId },
    }),
  ]);
  if (account.status !== 'rejected' && !isCoolingOff(until, at) && !isCoolingOff(from, at)) {
    // More than 14 days after the change: Stripe pays out on, so the admins must act at once.
    await noteReport(deps, context, { id: reportId, sellerId }, 'no-pause', at);
  }
  return ok(undefined);
}

/** The owner of the session's own seller, never an admin who acts as one. */
function ownerOf(
  context: CallContext,
): { readonly sellerId: Id<'Seller'>; readonly accountId: string } | null {
  const { actor } = context;
  const sellerId = sellerIdOf(context);
  return sellerId === null || actor.kind !== 'authenticated' || isActingAs(actor)
    ? null
    : { sellerId: sellerId as Id<'Seller'>, accountId: actor.accountId };
}

/**
 * `report-payout-account-change`: "This wasn't me", by the Seller Owner with a current two-step code. The
 * change must be the seller's own; that is looked at before the code is spent.
 */
export async function reportOwnChange(
  deps: PaymentsDependencies,
  context: CallContext,
  input: SellerReportInput,
): Promise<Result<PayoutAccountView, SellerReportFailure>> {
  const owner = ownerOf(context);
  if (owner === null) return err({ code: 'access.denied' });
  const changeId = idOf<'PayoutChange'>(input?.changeId);
  if (changeId === null) return err(NOT_FOUND);
  const { market } = context;
  const seen = await deps.unitOfWork.run<undefined, SellerReportFailure>(
    market,
    async () => {
      if ((await deps.reports.changeOf(market, owner.sellerId, changeId)) === null) {
        return err(NOT_FOUND);
      }
      return (await reportedBefore(deps, context, owner.sellerId, changeId, 'seller-panel'))
        ? err(ALREADY_REPORTED)
        : ok(undefined);
    },
    { readOnly: true },
  );
  if (!seen.ok) return seen;
  const confirmed = await confirmOwner(deps, context, input.code);
  if (!confirmed.ok) return confirmed;
  const placed = await deps.unitOfWork.run(market, () =>
    placeReport(deps, context, owner.sellerId, changeId, 'seller-panel', owner.accountId),
  );
  return placed.ok ? viewPayoutAccount(deps, context) : placed;
}

/**
 * `withdraw-payout-account-change-report`: the Seller Owner takes the report back, with a code. It lets
 * nothing go by itself: the pause and the hold stay until an admin has settled the report.
 */
export async function withdrawOwnReport(
  deps: PaymentsDependencies,
  context: CallContext,
  input: SellerReportInput,
): Promise<Result<PayoutAccountView, SellerReportFailure>> {
  const owner = ownerOf(context);
  if (owner === null) return err({ code: 'access.denied' });
  const changeId = idOf<'PayoutChange'>(input?.changeId);
  if (changeId === null) return err(NOT_FOUND);
  const { market } = context;
  const open = async (): Promise<Result<PayoutAccountReport, SellerReportFailure>> => {
    const report = governingReport(await reportsOf(deps, context, owner.sellerId, changeId));
    if (report === null) return err(NOT_FOUND);
    return report.channel === 'support' || report.resolvedAt !== null
      ? err({ code: 'payments.payout-account.report-not-withdrawable' })
      : ok(report);
  };
  const seen = await deps.unitOfWork.run(market, open, { readOnly: true });
  if (!seen.ok) return seen;
  const confirmed = await confirmOwner(deps, context, input.code);
  if (!confirmed.ok) return confirmed;
  const done = await deps.unitOfWork.run<undefined, SellerReportFailure>(market, async () => {
    const at = deps.clock.now();
    await deps.accounts.lockForTransfer(market, owner.sellerId, at);
    const current = await open();
    if (!current.ok) return current;
    const report = current.value;
    if (report.withdrawnAt !== null) return ok(undefined);
    if (!(await deps.reports.withdraw(market, report.id, owner.accountId, at))) {
      throw new Error('payments: a locked report moved');
    }
    await deps.audit.record(
      context,
      PayoutChangeReportWithdrawn.entry(owner.sellerId, {
        after: { reportId: report.id as Id<'PayoutAccountReport'>, changeId },
      }),
    );
    await noteReport(deps, context, report, 'withdrawn', at);
    return ok(undefined);
  });
  return done.ok ? viewPayoutAccount(deps, context) : done;
}

/** An admin session of the admin's own, the seller and the change of an admin route. */
function adminStep(
  context: CallContext,
  input: AdminReportInput,
): Result<
  {
    readonly accountId: string;
    readonly sellerId: Id<'Seller'>;
    readonly changeId: Id<'PayoutChange'>;
  },
  AccessDenied | NotFound
> {
  const { actor } = context;
  if (actor.kind !== 'authenticated' || !isPlatformAdminActor(actor)) {
    return err({ code: 'access.denied' });
  }
  const sellerId = idOf<'Seller'>(input?.sellerId);
  const changeId = idOf<'PayoutChange'>(input?.changeId);
  return sellerId === null || changeId === null
    ? err(NOT_FOUND)
    : ok({ accountId: actor.accountId, sellerId, changeId });
}

/**
 * `report-payout-account-change-for-seller`: support reports for an owner who cannot use the panel,
 * because somebody else may hold it. The panel can never take such a report back.
 */
export async function reportForSeller(
  deps: AdminReportDependencies,
  context: CallContext,
  input: AdminReportInput,
): Promise<Result<ConnectedAccountDetail, AdminReportFailure>> {
  const step = adminStep(context, input);
  if (!step.ok) return step;
  const { accountId, sellerId, changeId } = step.value;
  const { market } = context;
  const placed = await deps.unitOfWork.run<undefined, AdminReportFailure>(market, async () => {
    // Found first: the answer to a code asked for says nothing about another seller's change.
    if ((await deps.reports.changeOf(market, sellerId, changeId)) === null) return err(NOT_FOUND);
    if (await reportedBefore(deps, context, sellerId, changeId, 'support')) {
      return err(ALREADY_REPORTED);
    }
    const proven = await spendProof(deps, context, reportSubject(changeId, 'report'));
    if (!proven.ok) return proven;
    return placeReport(deps, context, sellerId, changeId, 'support', accountId);
  });
  return placed.ok ? viewConnectedAccount(deps, context, { sellerId }) : placed;
}

const isOpen = (report: PayoutAccountReport): boolean => report.resolvedAt === null;

/** Why this report cannot be settled this way, or null. */
function resolutionProblem(
  report: PayoutAccountReport,
  account: ConnectedAccountRecord,
  resolution: ReportResolution,
  detectedAt: Temporal.Instant,
): AdminReportFailure | null {
  if (report.resolvedAt !== null) return { code: 'payments.payout-account.report-settled' };
  if (resolution === 'account-closed') {
    // The account the change was made on: the one of now, or an earlier one that is closed for good.
    return account.status === 'rejected' || isOfReplacedAccount(account, detectedAt)
      ? null
      : { code: 'payments.payout-account.not-closed' };
  }
  return report.channel === 'support' || report.withdrawnAt === null
    ? { code: 'payments.payout-account.report-not-withdrawn' }
    : null;
}

/**
 * `resolve-payout-account-change-report`: an admin settles a report, with a code for this report and this
 * way. `owner-confirmed` ends the pause, at the earliest with the waiting period and only when no other
 * report of the seller is open. `account-closed` ends nothing: a closed account is never paid from. The
 * hold of commission-payouts is released there, by its own rule.
 */
export async function resolveReport(
  deps: AdminReportDependencies,
  context: CallContext,
  input: ResolveReportInput,
): Promise<Result<ConnectedAccountDetail, AdminReportFailure>> {
  const step = adminStep(context, input);
  if (!step.ok) return step;
  const { accountId, sellerId, changeId } = step.value;
  const resolution = input.resolution;
  if (!isReportResolution(resolution)) {
    return err({ code: 'validation.failed', fields: [{ path: 'resolution', code: 'value' }] });
  }
  const { market } = context;
  const done = await deps.unitOfWork.run<undefined, AdminReportFailure>(market, async () => {
    const at = deps.clock.now();
    const account = await deps.accounts.lockForTransfer(market, sellerId, at);
    const reports = await reportsOf(deps, context, sellerId, changeId);
    const report = governingReport(reports);
    const change = await deps.reports.changeOf(market, sellerId, changeId);
    if (account === null || report === null || change === null) return err(NOT_FOUND);
    const problem = resolutionProblem(report, account, resolution, change.detectedAt);
    if (problem !== null) return err(problem);
    const proven = await spendProof(deps, context, reportSubject(changeId, resolution));
    if (!proven.ok) return proven;
    // A closed account answers both reports of the change; an owner's word only the owner's own.
    const settled = resolution === 'account-closed' ? reports.filter(isOpen) : [report];
    for (const { id } of settled) {
      if (!(await deps.reports.resolve(market, id, resolution, accountId, at))) {
        throw new Error('payments: a locked report moved');
      }
    }
    const paused = account.payoutsPausedUntil;
    const end = laterOf(at, account.coolingOffUntil) ?? at;
    if (
      resolution === 'owner-confirmed' &&
      // Nothing is paid from a closed account, and the database keeps its pause.
      account.status !== 'rejected' &&
      isCoolingOff(paused, end) &&
      (await deps.reports.openOf(market, sellerId)).length === 0 &&
      !(await deps.accounts.movePause(market, sellerId, paused, end, at))
    ) {
      throw new Error('payments: a locked account moved');
    }
    for (const { id } of settled) {
      await deps.audit.record(
        context,
        PayoutChangeReportResolved.entry(sellerId, {
          after: { reportId: id as Id<'PayoutAccountReport'>, changeId, resolution },
        }),
      );
    }
    return ok(undefined);
  });
  return done.ok ? viewConnectedAccount(deps, context, { sellerId }) : done;
}
