import type { Id } from '@mondapac/shared-kernel';

/**
 * A decision that the owner of the platform gave once, kept beside what it covers
 * (`config/language-seed/<MARKET>.json`): it stands where an account would, for the texts and the languages
 * that come with a release (ADR-0068 decision 5, amended 30 Dec 2026). It is never a person's name.
 */
export interface OwnerOrder {
  /** The order's name in the file: lower-case letters, digits and hyphens, at most 40 (CHECK). */
  readonly ownerOrder: string;
}

export const OWNER_ORDER_NAME = /^[a-z0-9][a-z0-9-]{2,39}$/u;

/** Who decided: an account, or the owner's order. */
export type DecidedBy = Id<'Account'> | OwnerOrder;

export const isOwnerOrder = (by: DecidedBy): by is OwnerOrder => typeof by === 'object';

/** The two columns of a row that names who decided: exactly one of them is set. */
export const decidedColumns = (
  by: DecidedBy,
): { readonly accountId: Id<'Account'> | null; readonly order: string | null } =>
  isOwnerOrder(by)
    ? { accountId: null, order: by.ownerOrder }
    : { accountId: by, order: null };

/** Reads the two columns back. An account wins: a node of an older release leaves the order there. */
export function decidedByOf(accountId: string | null, order: string | null): DecidedBy {
  if (accountId !== null) return accountId as Id<'Account'>;
  if (order === null) throw new Error('languages: a row without an account and without an order');
  return { ownerOrder: order };
}
