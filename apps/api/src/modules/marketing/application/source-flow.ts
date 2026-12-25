import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  earliestOf,
  sameSource,
  sourceIdOf,
  type AccountSource,
  type ClaimOutcome,
} from '../domain/source';
import { EARLIER_SOURCE_OWNERS, type EarlierSources } from './ports/earlier-sources';
import type { SourceRepository } from './ports/source.repository';

// The one source of a buyer account and of a shop (marketing plan PR 3.2; ADR-0065). customers and
// promotions claim here before they write their own row; the primary key keeps the first claim.
// Not switched per Market: it only decides which of the two existing doors a buyer came through.

export interface SourceDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sources: SourceRepository;
  readonly earlier: EarlierSources;
  readonly clock: Clock;
}

export type SourceFailure =
  | AccessDenied
  | { readonly code: 'validation.failed' }
  | { readonly code: 'marketing.unavailable' };

/** The account or the shop a call acts for as itself; a Login-as session claims nothing. */
function selfOf(context: CallContext) {
  const { actor } = context;
  if (actor.kind !== 'authenticated') return null;
  if (Object.hasOwn(actor, 'actingAs') && (actor as { actingAs?: unknown }).actingAs != null) {
    return null;
  }
  return actor;
}

function customerOf(context: CallContext): Id<'Account'> | null {
  const actor = selfOf(context);
  return actor?.population === 'customer' ? actor.accountId : null;
}

function sellerOf(context: CallContext): Id<'Seller'> | null {
  const actor = selfOf(context);
  return actor?.population === 'seller' ? actor.sellerId : null;
}

const isId = (value: unknown): boolean => typeof value === 'string' && parseId(value).ok;

/** The stored source of an account, or null. */
export async function accountSourceOf(
  deps: SourceDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
): Promise<Result<AccountSource | null, SourceFailure>> {
  if (!isId(accountId)) return err({ code: 'validation.failed' });
  return deps.unitOfWork.run<AccountSource | null, SourceFailure>(
    context.market,
    async () => ok((await deps.sources.findAccount(context.market, accountId))?.source ?? null),
    { readOnly: true },
  );
}

/** The signed-in customer's source: the stored one, else the earliest row not copied yet. */
export async function ownAccountSource(
  deps: SourceDependencies,
  context: CallContext,
): Promise<Result<AccountSource | null, SourceFailure>> {
  const accountId = customerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const stored = await accountSourceOf(deps, context, accountId);
  if (!stored.ok || stored.value !== null) return stored;
  const earlier = await deps.earlier.own(context);
  if (!earlier.ok) return err({ code: 'marketing.unavailable' });
  return ok(earliestOf(earlier.value)?.source ?? null);
}

/**
 * Claims the source for the signed-in customer. An older row nobody copied yet came first, so it is
 * stored in place of the claim. Two claims at once: the primary key keeps one, the other reads it.
 */
export async function claimOwnAccountSource(
  deps: SourceDependencies,
  context: CallContext,
  source: AccountSource,
): Promise<Result<ClaimOutcome, SourceFailure>> {
  const accountId = customerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  if (!isId(sourceIdOf(source)) || sourceIdOf(source) === accountId) {
    return err({ code: 'validation.failed' });
  }
  const stored = await accountSourceOf(deps, context, accountId);
  if (!stored.ok) return stored;
  if (stored.value !== null) return ok(sameSource(stored.value, source) ? 'held' : 'taken');

  const earlier = await deps.earlier.own(context);
  if (!earlier.ok) return err({ code: 'marketing.unavailable' });
  const record = earliestOf(earlier.value) ?? { accountId, source, claimedAt: deps.clock.now() };
  return deps.unitOfWork.run<ClaimOutcome, SourceFailure>(context.market, async () => {
    const inserted = await deps.sources.insertAccount(context.market, record);
    const now = inserted ? record : await deps.sources.findAccount(context.market, accountId);
    if (now === null) return err({ code: 'marketing.unavailable' });
    return ok(sameSource(now.source, source) ? 'held' : 'taken');
  });
}

/** Claims the shop that brought the caller's own shop. */
export async function claimOwnSellerSource(
  deps: SourceDependencies,
  context: CallContext,
  referringSellerId: Id<'Seller'>,
): Promise<Result<ClaimOutcome, SourceFailure>> {
  const sellerId = sellerOf(context);
  if (sellerId === null) return err({ code: 'access.denied' });
  if (!isId(referringSellerId) || referringSellerId === sellerId) {
    return err({ code: 'validation.failed' });
  }
  const record = { sellerId, referringSellerId, claimedAt: deps.clock.now() };
  return deps.unitOfWork.run<ClaimOutcome, SourceFailure>(context.market, async () => {
    const inserted = await deps.sources.insertSeller(context.market, record);
    const now = inserted ? record : await deps.sources.findSeller(context.market, sellerId);
    if (now === null) return err({ code: 'marketing.unavailable' });
    return ok(now.referringSellerId === referringSellerId ? 'held' : 'taken');
  });
}

/** The shop that brought a shop, or null. */
export async function sellerSourceOf(
  deps: SourceDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
): Promise<Result<Id<'Seller'> | null, SourceFailure>> {
  if (!isId(sellerId)) return err({ code: 'validation.failed' });
  return deps.unitOfWork.run<Id<'Seller'> | null, SourceFailure>(
    context.market,
    async () =>
      ok((await deps.sources.findSeller(context.market, sellerId))?.referringSellerId ?? null),
    { readOnly: true },
  );
}

/** Rows read and written at a time by {@link moveEarlierSources}. */
export const MOVE_PAGE = 500;

export interface MoveReport {
  readonly read: number;
  readonly added: number;
  /** Accounts whose stored source was replaced by one that came earlier. */
  readonly corrected: number;
}

/**
 * Copies the rows `customers` and `promotions` hold into the account sources, page by page. It can
 * run again at any time and in any order: the earliest claim ends up stored. The owners' rows are
 * never changed, so going back to the version before loses nothing.
 */
export async function moveEarlierSources(
  deps: SourceDependencies,
  context: CallContext,
): Promise<Result<MoveReport, SourceFailure>> {
  const report = { read: 0, added: 0, corrected: 0 };
  for (const owner of EARLIER_SOURCE_OWNERS) {
    let after: Id<'Account'> | null = null;
    for (;;) {
      const page = await deps.earlier.page(context, owner, after, MOVE_PAGE);
      if (!page.ok) return err({ code: 'marketing.unavailable' });
      const last = page.value.at(-1);
      if (last === undefined) break;
      const moved = await deps.unitOfWork.run(context.market, async () =>
        ok(await deps.sources.moveAccounts(context.market, page.value)),
      );
      if (!moved.ok) return err({ code: 'marketing.unavailable' });
      report.read += page.value.length;
      report.added += moved.value.added;
      report.corrected += moved.value.corrected;
      if (page.value.length < MOVE_PAGE) break;
      after = last.accountId;
    }
  }
  return ok(report);
}
