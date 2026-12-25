import type { CallContext } from '@mondapac/shared-kernel';
import type { Owner, PromotionDraft } from '../domain/promotion';
import type { PromotionHours } from '../domain/promotion-hours';
import type { PromotionsSettings } from './ports/promotions-policy';
import type { PromotionsDependencies } from './promotions-dependencies';

/**
 * Whose clock the hours of an owner's promotions are on (ADR-0005, marketing plan R21): the seller's
 * own zone, or the Market's for the platform, its shared campaigns and a seller without an approved
 * file. Null when the seller's zone could not be read: nothing is saved on a guess. Called before
 * any unit opens.
 */
export async function hoursZoneOf(
  deps: PromotionsDependencies,
  context: CallContext,
  owner: Owner,
  settings: Pick<PromotionsSettings, 'timeZone'>,
): Promise<string | null> {
  if (owner.kind === 'platform') return settings.timeZone;
  const answer = await deps.sellerActivity.operatingZone(context, owner.sellerId);
  return answer === null ? null : (answer.zone ?? settings.timeZone);
}

/**
 * The clock the date on a pack is read on (marketing plan PR 2.4): the owner's own, so a sale of a
 * near-expiry pack cannot run on past the day by naming a zone further west. Null for no date;
 * `unavailable` when the zone is not known.
 */
export async function packZoneOf(
  deps: PromotionsDependencies,
  context: CallContext,
  owner: Owner,
  settings: Pick<PromotionsSettings, 'timeZone'>,
  draft: Pick<PromotionDraft, 'packDate'>,
): Promise<string | null> {
  if (draft.packDate === null) return null;
  return (await hoursZoneOf(deps, context, owner, settings)) ?? 'unavailable';
}

/** The hours of a draft with their zone; `unavailable` when it has hours and the zone is not known. */
export async function hoursOf(
  deps: PromotionsDependencies,
  context: CallContext,
  owner: Owner,
  settings: Pick<PromotionsSettings, 'timeZone'>,
  draft: Pick<PromotionDraft, 'hours'>,
): Promise<PromotionHours | null | 'unavailable'> {
  if (draft.hours === null) return null;
  const timeZone = await hoursZoneOf(deps, context, owner, settings);
  return timeZone === null ? 'unavailable' : { ...draft.hours, timeZone };
}
