import type { Id, Temporal } from '@mondapac/shared-kernel';

// Who brought a buyer account or a shop (marketing plan PR 3.2; ADR-0065). One source each: the
// first valid claim stays, and repeating it is not a second one. Pure.

/** Who brought a buyer: another buyer (their code) or a shop (its invite link). */
export type AccountSource =
  | { readonly kind: 'FRIEND'; readonly accountId: Id<'Account'> }
  | { readonly kind: 'SELLER'; readonly sellerId: Id<'Seller'> };

export interface AccountSourceRecord {
  readonly accountId: Id<'Account'>;
  readonly source: AccountSource;
  readonly claimedAt: Temporal.Instant;
}

/** Who brought a shop. Today only another shop; an agent comes with its own change. */
export interface SellerSourceRecord {
  readonly sellerId: Id<'Seller'>;
  readonly referringSellerId: Id<'Seller'>;
  readonly claimedAt: Temporal.Instant;
}

/** `held`: it is theirs, now or already. `taken`: another source came first. */
export type ClaimOutcome = 'held' | 'taken';

export const sourceIdOf = (source: AccountSource): string =>
  source.kind === 'FRIEND' ? source.accountId : source.sellerId;

export const sameSource = (a: AccountSource, b: AccountSource): boolean =>
  a.kind === b.kind && sourceIdOf(a) === sourceIdOf(b);

/** The record that came first; on the same instant, the one a shop brought. */
export function earliestOf(records: readonly AccountSourceRecord[]): AccountSourceRecord | null {
  let first: AccountSourceRecord | null = null;
  for (const record of records) {
    const gap =
      first === null ? -1 : record.claimedAt.epochMilliseconds - first.claimedAt.epochMilliseconds;
    if (gap < 0 || (gap === 0 && record.source.kind === 'SELLER')) first = record;
  }
  return first;
}
