// Reporting's reads of the credits admins gave (Net revenue PR 1.2): the request checks and the
// read-only units behind `WalletReportingFacade`. Rule `system` on every use case.
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  MAX_ADMIN_CREDIT_REPORT_IDS,
  MAX_ADMIN_CREDIT_REPORT_PAGE,
  type AdminCreditReportFailure,
  type AdminCreditReportPage,
  type AdminCreditReportRow,
  type AdminCreditReportWindow,
} from '../contracts/wallet-reporting.facade';
import type { AdminCreditReportReader } from './ports/admin-credit-report.reader';

export interface AdminCreditReportDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly reader: AdminCreditReportReader;
}

export interface AdminCreditsByIdInput {
  readonly creditIds: readonly Id<'WalletCreditRequest'>[];
}

export interface AdminCreditsGivenInput {
  readonly window: AdminCreditReportWindow;
  readonly after: string | null;
  readonly limit: number;
}

const invalid = err({ code: 'validation.failed' } as const);

const isInstant = (value: unknown): value is Temporal.Instant =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { epochNanoseconds?: unknown }).epochNanoseconds === 'bigint';

const idOf = <K extends string>(value: unknown): Id<K> | null => {
  const parsed = typeof value === 'string' ? parseId<K>(value) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
};

/** 1 to 100 well-formed ids, made distinct; null for any other request. */
function idsOf<K extends string>(asked: unknown): Id<K>[] | null {
  if (!Array.isArray(asked) || asked.length === 0 || asked.length > MAX_ADMIN_CREDIT_REPORT_IDS) {
    return null;
  }
  const ids = new Set<Id<K>>();
  for (const value of asked as unknown[]) {
    const id = idOf<K>(value);
    if (id === null) return null;
    ids.add(id);
  }
  return [...ids];
}

/** The admin credits of the ids: 1 to 100 well-formed ids, else `validation.failed`. */
export async function adminCreditsById(
  deps: AdminCreditReportDependencies,
  context: CallContext,
  input: AdminCreditsByIdInput,
): Promise<Result<readonly AdminCreditReportRow[], AdminCreditReportFailure>> {
  const ids = idsOf<'WalletCreditRequest'>(input?.creditIds);
  if (ids === null) return invalid;
  return deps.unitOfWork.run<readonly AdminCreditReportRow[], AdminCreditReportFailure>(
    context.market,
    async () => ok(await deps.reader.creditsOf(context.market, ids)),
    { readOnly: true },
  );
}

/** One page of admin credits of the window: a forward window, a well-formed cursor, 1 to 500. */
export async function adminCreditsGiven(
  deps: AdminCreditReportDependencies,
  context: CallContext,
  input: AdminCreditsGivenInput,
): Promise<Result<AdminCreditReportPage, AdminCreditReportFailure>> {
  const window = input?.window;
  if (window === undefined || window === null || !isInstant(window.to)) return invalid;
  if (window.from !== null && !isInstant(window.from)) return invalid;
  if (window.from !== null && window.from.epochNanoseconds >= window.to.epochNanoseconds) {
    return invalid;
  }
  const limit = input.limit;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_ADMIN_CREDIT_REPORT_PAGE) return invalid;
  let after: Id<'WalletCreditRequest'> | null = null;
  if (input.after !== null) {
    after = idOf<'WalletCreditRequest'>(input.after);
    if (after === null) return invalid;
  }
  const checked = { from: window.from, to: window.to };
  return deps.unitOfWork.run<AdminCreditReportPage, AdminCreditReportFailure>(
    context.market,
    async () => ok(await deps.reader.creditsGiven(context.market, checked, after, limit)),
    { readOnly: true },
  );
}
