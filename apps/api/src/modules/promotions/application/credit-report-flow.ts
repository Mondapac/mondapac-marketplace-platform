// Reporting's reads of the wallet credits promotions owe (Net revenue PR 1.2): the request checks
// and the read-only units behind `PromotionsReportingFacade`. Rule `system` on every use case.
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  MAX_CREDIT_REPORT_IDS,
  MAX_CREDIT_REPORT_PAGE,
  type CreditReportFailure,
  type CreditReportPage,
  type CreditReportRow,
  type CreditReportWindow,
} from '../contracts/promotions-reporting.facade';
import type { CreditReportReader } from './ports/credit-report.reader';

export interface CreditReportDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly reader: CreditReportReader;
}

export interface CashbackOfOrdersInput {
  readonly orderIds: readonly Id<'Order'>[];
}

export interface ReferralCreditsInput {
  readonly creditIds: readonly Id<'PromotionCredit'>[];
}

export interface ReferralCreditsGivenInput {
  readonly window: CreditReportWindow;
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
  if (!Array.isArray(asked) || asked.length === 0 || asked.length > MAX_CREDIT_REPORT_IDS) {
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

/** The cashback of the orders: 1 to 100 well-formed ids, else `validation.failed`. */
export async function cashbackOfOrders(
  deps: CreditReportDependencies,
  context: CallContext,
  input: CashbackOfOrdersInput,
): Promise<Result<readonly CreditReportRow[], CreditReportFailure>> {
  const ids = idsOf<'Order'>(input?.orderIds);
  if (ids === null) return invalid;
  return deps.unitOfWork.run<readonly CreditReportRow[], CreditReportFailure>(
    context.market,
    async () => ok(await deps.reader.cashbackOfOrders(context.market, ids)),
    { readOnly: true },
  );
}

/** The referral rewards of the ids: the same request check. */
export async function referralCredits(
  deps: CreditReportDependencies,
  context: CallContext,
  input: ReferralCreditsInput,
): Promise<Result<readonly CreditReportRow[], CreditReportFailure>> {
  const ids = idsOf<'PromotionCredit'>(input?.creditIds);
  if (ids === null) return invalid;
  return deps.unitOfWork.run<readonly CreditReportRow[], CreditReportFailure>(
    context.market,
    async () => ok(await deps.reader.referralCreditsOf(context.market, ids)),
    { readOnly: true },
  );
}

/** One page of referral rewards of the window: a forward window, a well-formed cursor, 1 to 500. */
export async function referralCreditsGiven(
  deps: CreditReportDependencies,
  context: CallContext,
  input: ReferralCreditsGivenInput,
): Promise<Result<CreditReportPage, CreditReportFailure>> {
  const window = input?.window;
  if (window === undefined || window === null || !isInstant(window.to)) return invalid;
  if (window.from !== null && !isInstant(window.from)) return invalid;
  if (window.from !== null && window.from.epochNanoseconds >= window.to.epochNanoseconds) {
    return invalid;
  }
  const limit = input.limit;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_CREDIT_REPORT_PAGE) return invalid;
  let after: Id<'PromotionCredit'> | null = null;
  if (input.after !== null) {
    after = idOf<'PromotionCredit'>(input.after);
    if (after === null) return invalid;
  }
  const checked = { from: window.from, to: window.to };
  return deps.unitOfWork.run<CreditReportPage, CreditReportFailure>(
    context.market,
    async () => ok(await deps.reader.referralCreditsGiven(context.market, checked, after, limit)),
    { readOnly: true },
  );
}
