import type { CallContext, Clock, Id, Money } from '@mondapac/shared-kernel';
import type { CatalogActivitiesFacade } from '../../catalog';
import type { CertificationFacade } from '../../certification';
import type { OrderingRankingFacade } from '../../ordering';
import type { PricingSpecialsFacade } from '../../pricing';
import type { PromotionsFacade } from '../../promotions';
import type { ReviewsFacade } from '../../reviews';
import { openSpans, type SellersFacade } from '../../sellers';
import type { SettingsFacade } from '../../settings';
import type { ShippingFacade } from '../../shipping';
import type {
  DirectoryDeliveryMethod,
  DirectoryOpenTime,
  DirectoryRating,
} from '../domain/store-directory';
import type { SearchPolicy } from '../application/ports/search-policy';
import type {
  DirectorySourceStore,
  DirectoryStoreOffer,
  StoreDirectorySources,
} from '../application/ports/store-directory-sources';

/** Sellers, shipping, certification and promotions take at most 100 seller ids per call. */
const SELLER_BATCH = 100;
/** Catalog's labels call takes at most 200 activity ids. */
const ACTIVITY_BATCH = 200;
/** Certification's valid-types call takes at most 20 type codes. */
const TYPE_BATCH = 20;
/** Reviews answers one seller per call: at most this many calls run at once. */
const RATING_CONCURRENCY = 8;

const SHIPPING_METHOD: Readonly<Record<string, DirectoryDeliveryMethod>> = {
  pickup: 'pickup',
  instant: 'instant',
  same_day: 'same-day',
  scheduled: 'scheduled',
};

const batches = <T>(values: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let at = 0; at < values.length; at += size) out.push(values.slice(at, at + size));
  return out;
};

/**
 * {@link StoreDirectorySources} over the owners' facades, each called with the request's context
 * unchanged (rule `anonymous` everywhere). Every refusal or fault answers `null` for that source
 * (sellers' too: the use case then fails the read); nothing is guessed.
 */
export class FacadeStoreDirectorySources implements StoreDirectorySources {
  constructor(
    private readonly sellers: SellersFacade,
    private readonly activities: CatalogActivitiesFacade,
    private readonly certification: CertificationFacade,
    private readonly shipping: ShippingFacade,
    private readonly reviews: ReviewsFacade,
    private readonly policy: SearchPolicy,
    private readonly ranking: OrderingRankingFacade,
    private readonly promotions: PromotionsFacade,
    private readonly specials: PricingSpecialsFacade,
    private readonly settings: SettingsFacade,
    private readonly clock: Clock,
  ) {}

  async stores(context: CallContext): Promise<readonly DirectorySourceStore[] | null> {
    try {
      const answer = await this.sellers.publishedStoreDirectory(context);
      if (!answer.ok) return null;
      return answer.value.map((store) => ({
        sellerId: store.sellerId,
        slug: store.slug,
        name: store.name,
        serviceAreaCode: store.serviceAreaCode,
        serviceAreaName: store.serviceAreaName,
        sellingSince: store.sellingSince,
        firstApprovedAt: store.firstApprovedAt,
        ...(store.minimumOrder === undefined ? {} : { minimumOrder: store.minimumOrder }),
        logo:
          store.logo === null
            ? null
            : { id: store.logo.id, width: store.logo.width, height: store.logo.height },
        activityIds: store.activityIds,
      }));
    } catch {
      return null;
    }
  }

  async activityNames(
    context: CallContext,
    activityIds: readonly Id<'BusinessActivity'>[],
  ): Promise<ReadonlyMap<
    Id<'BusinessActivity'>,
    { readonly code: string; readonly name: string }
  > | null> {
    const names = new Map<Id<'BusinessActivity'>, { code: string; name: string }>();
    try {
      for (const batch of batches(activityIds, ACTIVITY_BATCH)) {
        const answer = await this.activities.businessActivityLabels(context, batch);
        if (!answer.ok) return null;
        // An archived activity is not a filter a buyer can pick.
        for (const [id, label] of answer.value) {
          if (label.active) names.set(id, { code: label.code, name: label.name });
        }
      }
    } catch {
      return null;
    }
    return names;
  }

  async certifications(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<
    Id<'Seller'>,
    readonly { readonly code: string; readonly name: string }[]
  > | null> {
    try {
      const types = await this.certification.certificationTypes(context, { status: 'active' });
      if (!types.ok) return null;
      const locale = this.policy.settings(context.market).locale;
      // CERT-24: a self-declared type is a seller claim, not a certificate the platform checked,
      // so only third-party document types are shown (as on the product page's seller basis).
      const names = new Map(
        types.value
          .filter((type) => type.verificationMode === 'THIRD_PARTY_DOCUMENT')
          .map((type) => {
            const text = type.locales[locale] ?? Object.values(type.locales)[0];
            return [String(type.code), text?.name ?? String(type.code)] as const;
          }),
      );
      const held = new Map<Id<'Seller'>, { code: string; name: string }[]>();
      if (names.size === 0) return held;
      for (const sellers of batches(sellerIds, SELLER_BATCH)) {
        for (const codes of batches([...names.keys()], TYPE_BATCH)) {
          const answer = await this.certification.sellerValidCertificateTypes(
            context,
            sellers,
            codes,
          );
          if (!answer.ok) return null;
          for (const row of answer.value) {
            const list = held.get(row.sellerId) ?? [];
            for (const code of row.validTypeCodes) {
              const name = names.get(code);
              if (name !== undefined) list.push({ code, name });
            }
            held.set(row.sellerId, list);
          }
        }
      }
      return held;
    } catch {
      return null;
    }
  }

  async delivery(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, readonly DirectoryDeliveryMethod[]> | null> {
    const offered = new Map<Id<'Seller'>, DirectoryDeliveryMethod[]>();
    try {
      for (const batch of batches(sellerIds, SELLER_BATCH)) {
        const answer = await this.shipping.deliveryAvailability(context, batch);
        if (!answer.ok) return null;
        for (const [sellerId, availability] of answer.value) {
          // A method the seller offers: open now, or same day closed only by today's cut-off.
          offered.set(
            sellerId,
            availability.methods.flatMap((m) => {
              const method = SHIPPING_METHOD[m.method];
              const open = m.available || m.reason === 'past-cut-off';
              return method !== undefined && open ? [method] : [];
            }),
          );
        }
      }
    } catch {
      return null;
    }
    return offered;
  }

  async ratings(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, DirectoryRating> | 'off' | null> {
    const ratings = new Map<Id<'Seller'>, DirectoryRating>();
    let failed = false;
    let off = false;
    let next = 0;
    const work = async (): Promise<void> => {
      while (!failed && next < sellerIds.length) {
        const sellerId = sellerIds[next++]!;
        const answer = await this.reviews.sellerSummary(context, sellerId);
        if (!answer.ok) {
          failed = true;
          off ||= answer.error.code === 'reviews.disabled';
          return;
        }
        const summary = answer.value;
        if (!summary.meetsMinimum || summary.averageTimes100 === null) continue;
        ratings.set(sellerId, {
          averageTimes100: summary.averageTimes100,
          satisfiedPercent:
            summary.satisfiedBps === null ? 0 : Math.round(summary.satisfiedBps / 100),
          count: summary.count,
        });
      }
    };
    try {
      await Promise.all(
        Array.from({ length: Math.min(RATING_CONCURRENCY, sellerIds.length) }, work),
      );
    } catch {
      return null;
    }
    // Reviews off in the Market (`reviews.disabled`) turns ratings off; any other failure is a
    // degraded read: no store shows a rating now.
    if (off) return 'off';
    return failed ? null : ratings;
  }

  async popularity(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, number> | null> {
    try {
      const answer = await this.ranking.sellerPopularity(context, { sellerIds });
      return answer.ok ? answer.value : null;
    } catch {
      return null;
    }
  }

  async freeDelivery(
    context: CallContext,
    stores: readonly { readonly sellerId: Id<'Seller'>; readonly serviceAreaCode: string }[],
  ): Promise<ReadonlyMap<Id<'Seller'>, Money> | 'off' | null> {
    // A delivery zone is a ServiceArea: a store's terms are read for its own area.
    const byArea = new Map<string, Id<'Seller'>[]>();
    for (const { sellerId, serviceAreaCode } of stores) {
      const area = byArea.get(serviceAreaCode);
      if (area === undefined) byArea.set(serviceAreaCode, [sellerId]);
      else area.push(sellerId);
    }
    const over = new Map<Id<'Seller'>, Money>();
    let on = false;
    try {
      for (const [zoneCode, sellers] of byArea) {
        for (const sellerIds of batches(sellers, SELLER_BATCH)) {
          const answer = await this.promotions.freeShippingTerms(context, { zoneCode, sellerIds });
          if (!answer.ok) return null;
          if (answer.value === null) continue;
          on = true;
          for (const sellerId of sellerIds) {
            const threshold =
              answer.value.mode === 'whole-cart'
                ? answer.value.threshold
                : answer.value.sellers.get(sellerId);
            if (threshold !== undefined) over.set(sellerId, threshold);
          }
        }
      }
    } catch {
      return null;
    }
    return on ? over : 'off';
  }

  async offersOnSpecial(context: CallContext): Promise<ReadonlySet<Id<'Offer'>> | null> {
    try {
      const answer = await this.specials.offersOnSpecial(context);
      return answer.ok ? answer.value : null;
    } catch {
      return null;
    }
  }

  async storeOffers(context: CallContext): Promise<readonly DirectoryStoreOffer[] | null> {
    try {
      const answer = await this.promotions.storeOffers(context);
      if (answer.ok) return answer.value;
      return answer.error.code === 'promotions.disabled' ? [] : null;
    } catch {
      return null;
    }
  }

  async openTimes(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, readonly DirectoryOpenTime[]> | 'off' | null> {
    const times = new Map<Id<'Seller'>, readonly DirectoryOpenTime[]>();
    try {
      const rules = await this.settings.orderAcceptance(context);
      if (rules === null) return null;
      if (!rules.storeHoursEnabled) return 'off';
      for (const batch of batches(sellerIds, SELLER_BATCH)) {
        const answer = await this.sellers.storeSchedulesOf(context, batch);
        if (!answer.ok) return null;
        const now = this.clock.now();
        for (const [sellerId, found] of answer.value) {
          if (found.kind !== 'schedule') continue;
          const { schedule } = found;
          // Yesterday's evening may still run; the composition is kept long after no midnight but one.
          const first = now.toZonedDateTimeISO(schedule.zone).toPlainDate().subtract({ days: 1 });
          times.set(
            sellerId,
            openSpans(schedule, first, 3).map(({ start, end }) => ({
              from: start.epochMilliseconds,
              to: end.epochMilliseconds,
            })),
          );
        }
      }
    } catch {
      return null;
    }
    return times;
  }
}
