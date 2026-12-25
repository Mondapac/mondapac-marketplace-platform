// Permission keys and access of the Exclusive perks page. Plain module, no 'use client': the page
// (a server component) reads these, and a value exported by a client module is only a reference on
// the server (calling it throws; a constant is not its string).
import { EARNINGS_VIEW_PERMISSION } from '../earnings/types.ts';

/**
 * The seller's own promotions: the API asks this one key to read, create, edit, pause and resume.
 * `promotions.promotion.view` and `.manage` are the platform's keys, which no seller can hold.
 */
export const OWN_PROMOTION_MANAGE_PERMISSION = 'promotions.own-promotion.manage';

/** The page opens with any one of these; each card then follows its own key. */
export const PERKS_VIEW_PERMISSIONS: readonly string[] = [
  OWN_PROMOTION_MANAGE_PERMISSION,
  EARNINGS_VIEW_PERMISSION,
];

/** Which perks cards a seller may see, from the permission keys of the session. */
export function perkAccessOf(permissionKeys: readonly string[]): {
  readonly showPromotions: boolean;
  readonly showCommission: boolean;
} {
  return {
    showPromotions: permissionKeys.includes(OWN_PROMOTION_MANAGE_PERMISSION),
    showCommission: permissionKeys.includes(EARNINGS_VIEW_PERMISSION),
  };
}
