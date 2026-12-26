import type { CallContext, Result } from '@mondapac/shared-kernel';

/** What the points program says now, for a reward of an invite in points. */
export interface InvitePointsProgram {
  /** The program runs: buyers earn points and see it. */
  readonly open: boolean;
  /** What buyers call the points; null before a name was set. */
  readonly name: string | null;
  /** The reward that gives the most money for its points; null while no reward gives money. */
  readonly price: { readonly points: number; readonly amountMinor: bigint } | null;
}

/**
 * What `promotions` asks about points it gives for an invite (marketing PR 6.7). Nothing of a buyer is
 * read, so everybody may ask: rule `anonymous`, and `system` for the system. Not exposed over HTTP. The
 * points themselves come in with `promotions.referral-points-earned.v1`.
 */
export interface LoyaltyInvitesFacade {
  pointsNow(context: CallContext): Promise<Result<InvitePointsProgram, { readonly code: string }>>;
}

/** Nest token of the {@link LoyaltyInvitesFacade}, provided and exported by `LoyaltyModule`. */
export const LOYALTY_INVITES_FACADE = Symbol('LOYALTY_INVITES_FACADE');
