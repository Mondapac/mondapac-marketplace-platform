import type { CallContext, Id } from '@mondapac/shared-kernel';

/** Who a buyer is, for the admin who asks. PERSONAL DATA: never stored, logged or audited here. */
export interface MemberName {
  /** Null when the customer gave none. */
  readonly displayName: string | null;
  readonly email: string;
}

/**
 * What the admin side asks identity about buyers, by the admin's own rights: `'denied'` when they may
 * not see customers, `'unavailable'` when identity cannot say. Called outside a unit.
 */
export interface MemberPeers {
  /** The accounts among `ids` that exist. */
  names(
    context: CallContext,
    ids: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<string, MemberName> | 'denied' | 'unavailable'>;
  /** By a part of the display name, 2 to 80 characters. The term is never logged. */
  search(
    context: CallContext,
    term: string,
  ): Promise<
    | { readonly accountIds: readonly Id<'Account'>[]; readonly capped: boolean }
    | 'denied'
    | 'unavailable'
  >;
  /**
   * Whose account it is: an active customer other than the admin, the admin's own, or none. Everything
   * that cannot be answered is `'unavailable'`: the caller refuses.
   */
  standing(
    context: CallContext,
    accountId: Id<'Account'>,
  ): Promise<'other' | 'own' | 'not-found' | 'unavailable'>;
}

export const MEMBER_PEERS = Symbol('MEMBER_PEERS');
