import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { BusinessActivityReader } from './ports/business-activity.reader';
import type { OfferReviewChecklistStore } from './ports/offer-review-checklist.store';
import type { SellerReviewActivitiesReader } from './ports/seller-review-activities.reader';

/** The most checklist item ids an approval may name (10 activities of 10 items, with room). */
export const MAX_OFFER_CHECKLIST_ITEM_IDS = 200;

/** One activity of the seller and its review checklist, for the reviewer's page. */
export interface OfferChecklistActivity {
  readonly id: Id<'BusinessActivity'>;
  readonly code: string;
  readonly active: boolean;
  readonly names: readonly { readonly locale: string; readonly name: string }[];
  readonly items: readonly { readonly id: Id<'ActivityChecklistItem'>; readonly text: string }[];
}

/**
 * What an approval of this Offer must tick (business activities v2, phase 5): `required` is false
 * when the seller already has a published Offer (only the first Offer is checked); otherwise every
 * item of every activity the seller carries, main first.
 */
export interface OfferChecklistBasis {
  readonly required: boolean;
  readonly activities: readonly OfferChecklistActivity[];
  readonly items: readonly {
    readonly itemId: Id<'ActivityChecklistItem'>;
    readonly activityId: Id<'BusinessActivity'>;
  }[];
}

export interface OfferChecklistDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly offerChecklist: OfferReviewChecklistStore;
  readonly reviewActivities: SellerReviewActivitiesReader;
  readonly activityReader: BusinessActivityReader;
}

const NOT_REQUIRED: OfferChecklistBasis = { required: false, activities: [], items: [] };

/**
 * Reads the checklist an approval of the Offer must tick: the first-Offer question and the
 * activities in read-only units, the seller's activities from `sellers` between them (no unit
 * held). Any failure is `access.unavailable` (the approval refuses: fail closed). An activity
 * catalog does not know is left out; an inactive one the seller still carries keeps its items.
 */
export async function offerChecklistBasis(
  deps: OfferChecklistDependencies,
  context: CallContext,
  offerId: Id<'Offer'>,
  sellerId: Id<'Seller'>,
): Promise<Result<OfferChecklistBasis, { readonly code: 'access.unavailable' }>> {
  const { market } = context;
  const first = await deps.unitOfWork.run(
    market,
    async () => ok(!(await deps.offerChecklist.sellerHasPublishedOffer(market, sellerId, offerId))),
    { readOnly: true },
  );
  if (!first.ok) return err({ code: 'access.unavailable' });
  if (!first.value) return ok(NOT_REQUIRED);

  const carried = await deps.reviewActivities.reviewActivityIdsOf(context, sellerId);
  if (!carried.ok) return err({ code: 'access.unavailable' });
  if (carried.value.length === 0) return ok({ required: true, activities: [], items: [] });

  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.activityReader.byIds(market, carried.value)),
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'access.unavailable' });
  const byId = new Map(read.value.map((state) => [state.id, state]));
  const activities = carried.value.flatMap((id): OfferChecklistActivity[] => {
    const state = byId.get(id);
    if (state === undefined) return [];
    return [
      {
        id,
        code: state.code,
        active: state.status === 'active',
        names: state.names,
        items: state.reviewChecklist.map((item) => ({ id: item.id, text: item.text })),
      },
    ];
  });
  const items = activities.flatMap((activity) =>
    activity.items.map((item) => ({ itemId: item.id, activityId: activity.id })),
  );
  return ok({ required: true, activities, items });
}

/**
 * The `checklistItemIds` of an approval: absent means none; otherwise an array of at most
 * {@link MAX_OFFER_CHECKLIST_ITEM_IDS} canonical ids, deduplicated.
 */
export function parseChecklistItemIds(
  raw: unknown,
): Result<
  readonly Id<'ActivityChecklistItem'>[],
  { readonly path: string; readonly code: string }
> {
  if (raw === undefined) return ok([]);
  if (!Array.isArray(raw)) return err({ path: 'checklistItemIds', code: 'type' });
  if (raw.length > MAX_OFFER_CHECKLIST_ITEM_IDS) {
    return err({ path: 'checklistItemIds', code: 'length' });
  }
  const ids = new Set<Id<'ActivityChecklistItem'>>();
  for (const value of raw) {
    if (typeof value !== 'string') return err({ path: 'checklistItemIds', code: 'format' });
    const id = parseId<'ActivityChecklistItem'>(value);
    if (!id.ok) return err({ path: 'checklistItemIds', code: 'format' });
    ids.add(id.value);
  }
  return ok([...ids]);
}
