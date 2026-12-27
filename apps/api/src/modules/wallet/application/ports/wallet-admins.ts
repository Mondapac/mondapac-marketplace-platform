import type { CallContext, Id } from '@mondapac/shared-kernel';

/** What the wallet asks identity about the admins who change its numbers. Not inside an open unit. */
export interface WalletAdmins {
  /** Display names; unknown is absent, never a throw. */
  namesOf(
    context: CallContext,
    ids: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<string, string>>;
  /** The admins who count as one of two; null when they cannot be read. Never throws. */
  settled(context: CallContext): Promise<readonly Id<'Account'>[] | null>;
}

export const WALLET_ADMINS = Symbol('WALLET_ADMINS');
