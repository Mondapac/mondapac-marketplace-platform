import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type {
  AccountFeeTotal,
  PaymentsReportFailure,
} from '../contracts/payments-reporting.facade';
import { ACCOUNT_FEE_TYPES } from '../domain/account-fee';
import type { AccountFeeStore } from './ports/account-fee-store';
import type { PaymentsPolicy } from './ports/payments-policy';
import type { StripeAccountFeeReader } from './ports/stripe-account-fee-reader';

const logger = new Logger('AccountFeeFlow');

export interface AccountFeeDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly fees: AccountFeeStore;
  readonly reader: StripeAccountFeeReader;
  readonly policy: Pick<PaymentsPolicy, 'marketCurrency'>;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/** Read again each time, for a bill that Stripe listed late. */
const OVERLAP_HOURS = 48;
/** Pages of one run, over all types. */
export const MAX_ACCOUNT_FEE_PAGES = 200;

export interface ReadAccountFeesSummary {
  readonly pages: number;
  /** Bills stored that were not stored before. */
  readonly stored: number;
  /** Everything up to now is stored. */
  readonly complete: boolean;
}

/**
 * `read-account-fees`: lists Stripe's own bills since the last run (the first run: all of them) and
 * stores the ones in the Market's currency. The place moves on only after everything was read, so a
 * run that stops half-way is made up by the next; a bill stored already is left as it is. No unit
 * is open during a Stripe call.
 */
export async function readAccountFees(
  deps: AccountFeeDependencies,
  context: CallContext,
): Promise<Result<ReadAccountFeesSummary, AccessDenied>> {
  const { market } = context;
  const currency = deps.policy.marketCurrency(market);
  const to = deps.clock.now();
  const last = await deps.unitOfWork.run<Temporal.Instant | null, never>(
    market,
    async () => ok(await deps.fees.readTo(market)),
    { readOnly: true },
  );
  if (!last.ok) return last;
  const from = last.value?.subtract({ hours: OVERLAP_HOURS }) ?? null;
  let pages = 0;
  let stored = 0;
  const stopped = (reason: string) => {
    // Without a key there is no Stripe account to read: not worth a line every run.
    if (reason !== 'no-key') {
      logger.error({
        msg: 'payments.read-account-fees.stopped',
        reason,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    return ok({ pages, stored, complete: false });
  };
  for (const type of ACCOUNT_FEE_TYPES) {
    let after: string | null = null;
    do {
      if (pages >= MAX_ACCOUNT_FEE_PAGES) return stopped('too-many');
      const page = await deps.reader.accountFees(type, { from, to }, after);
      if (page.kind !== 'page') return stopped(page.kind === 'silent' ? page.reason : page.kind);
      pages += 1;
      const ours = page.fees.filter((fee) => fee.currency === currency && fee.costMinor !== 0n);
      const added = await deps.unitOfWork.run<number, never>(market, async () =>
        ok(
          await deps.fees.insert(
            market,
            ours.map((fee) => ({ ...fee, ourId: deps.ids.next<'AccountFee'>() })),
            deps.clock.now(),
          ),
        ),
      );
      if (!added.ok) return added;
      stored += added.value;
      after = page.next;
    } while (after !== null);
  }
  const moved = await deps.unitOfWork.run<void, never>(market, async () =>
    ok(await deps.fees.moveReadTo(market, to, deps.clock.now())),
  );
  return moved.ok ? ok({ pages, stored, complete: true }) : moved;
}

/** What the stored bills of a window cost, and how far they were read. */
export async function accountFeeTotal(
  deps: AccountFeeDependencies,
  context: CallContext,
  window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
): Promise<Result<AccountFeeTotal, PaymentsReportFailure>> {
  if (window.from.epochMilliseconds >= window.to.epochMilliseconds) {
    return err({ code: 'validation.failed' });
  }
  const { market } = context;
  const currency = deps.policy.marketCurrency(market);
  return deps.unitOfWork.run<AccountFeeTotal, PaymentsReportFailure>(
    market,
    async () => {
      // The place first: what is stored between the two reads is then only extra, never missing.
      const readTo = await deps.fees.readTo(market);
      return ok({ amount: await deps.fees.total(market, currency, window), currency, readTo });
    },
    { readOnly: true },
  );
}
