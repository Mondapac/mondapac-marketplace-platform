import type { CallContext } from '@mondapac/shared-kernel';
import type { PointsPrice } from '../../domain/referral-terms';

/** What the points program says now, for a reward of an invite in points (marketing PR 6.7). */
export type InvitePointsNow =
  | {
      readonly known: true;
      /** The program is on and published. An admin's stop of the rewards does not close it. */
      readonly open: boolean;
      /** What buyers call the points; null before the program has a name. */
      readonly name: string | null;
      /** Null while no reward gives money: the points have no price. */
      readonly price: PointsPrice | null;
    }
  | { readonly known: false };

/**
 * `loyalty`'s answer, for whoever asks: a buyer, a visitor, an admin or the system. Never throws. Asked
 * before a unit opens.
 */
export interface InvitePoints {
  now(context: CallContext): Promise<InvitePointsNow>;
}

/** The price while it is known. */
export const priceOf = (points: InvitePointsNow): PointsPrice | null =>
  points.known ? points.price : null;

export const INVITE_POINTS = Symbol('PROMOTIONS_INVITE_POINTS');
