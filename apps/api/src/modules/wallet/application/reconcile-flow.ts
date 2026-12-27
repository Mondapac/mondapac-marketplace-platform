import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { WalletBooksMismatched } from '../domain/events';
import type { JournalCheckPage, ReconcileMismatch } from './ports/wallet.repository';
import type { WalletDependencies } from './wallet-dependencies';

/** The most mismatches one run reports; one more is read to know that there are more. */
export const MAX_REPORTED_MISMATCHES = 100;
/** Journals read by one statement, and the most statements of one run (5 million journals). */
export const JOURNAL_PAGE = 10_000;
export const MAX_JOURNAL_PAGES = 500;
/** One statement may take as long as the login role allows (30 seconds). */
const UNIT = { timeoutMs: 30_000 } as const;

export interface ReconcileReport {
  /** At most {@link MAX_REPORTED_MISMATCHES}. */
  readonly mismatches: readonly ReconcileMismatch[];
  readonly journalsRead: number;
  /** False when journals were left unread: too many of them, or too many mismatches already. */
  readonly complete: boolean;
  /** The error name when a page of journals could not be read (what was found is still reported). */
  readonly readError: string | null;
}

/**
 * Compares the Market's wallet books with themselves (marketing 3.1a2): the balances of every
 * account in one snapshot, then every journal, page by page, until `deadline` when there is one. It
 * reads only, in every wallet state: money that was given stays owed when the switch is off.
 */
export async function compareBooks(
  deps: WalletDependencies,
  context: CallContext,
  deadline: Temporal.Instant | null,
): Promise<Result<ReconcileReport, never>> {
  const { market } = context;
  const most = MAX_REPORTED_MISMATCHES + 1;
  const balances = await deps.unitOfWork.run<readonly ReconcileMismatch[], never>(
    market,
    async () => ok(await deps.wallet.balanceMismatches(market, most)),
    UNIT,
  );
  if (!balances.ok) return balances;
  const found = [...balances.value];
  let after: Id<'WalletJournal'> | null = null;
  let journalsRead = 0;
  let complete = false;
  let readError: string | null = null;
  for (let page = 0; page < MAX_JOURNAL_PAGES && found.length < most; page += 1) {
    if (deadline !== null && Temporal.Instant.compare(deps.clock.now(), deadline) >= 0) break;
    const from: Id<'WalletJournal'> | null = after;
    let checked: Result<JournalCheckPage, never>;
    try {
      checked = await deps.unitOfWork.run(
        market,
        async () =>
          ok(await deps.wallet.unbalancedJournals(market, from, JOURNAL_PAGE, most - found.length)),
        UNIT,
      );
    } catch (error: unknown) {
      // The mismatches found so far must still reach a person; the job then fails its run.
      readError = error instanceof Error ? error.name : 'unknown';
      break;
    }
    if (!checked.ok) return checked;
    found.push(...checked.value.mismatches);
    journalsRead += checked.value.read;
    after = checked.value.last;
    if (after === null || checked.value.read < JOURNAL_PAGE) {
      complete = found.length < most;
      break;
    }
  }
  const mismatches = found.slice(0, MAX_REPORTED_MISMATCHES);
  const all = complete && mismatches.length === found.length;
  return ok({ mismatches, journalsRead, complete: all, readError });
}

/**
 * The daily check of the wallet's own job. It changes no money and repairs nothing: when something
 * disagrees it publishes one event, which becomes an admin notice.
 */
export async function reconcile(
  deps: WalletDependencies,
  context: CallContext,
): Promise<Result<ReconcileReport, never>> {
  const { market } = context;
  const report = await compareBooks(deps, context, null);
  if (!report.ok) return report;
  const { mismatches } = report.value;
  if (mismatches.length > 0) {
    const published = await deps.unitOfWork.run<void, never>(market, async () => {
      await deps.outbox.append(context, [
        WalletBooksMismatched.record({
          aggregateId: deps.ids.next(),
          aggregateVersion: 1,
          occurredAt: deps.clock.now(),
          payload: { mismatches: mismatches.length },
        }),
      ]);
      return ok(undefined);
    });
    if (!published.ok) return published;
  }
  return report;
}
