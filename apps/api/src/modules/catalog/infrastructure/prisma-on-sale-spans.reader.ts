import { intersectSpans, spansOn, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext, OnOffStep } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { OnSaleSpansReader } from '../application/ports/on-sale-spans.reader';
import { sellUnitKey, type OnSaleSpansMap, type SellUnitKey } from '../contracts/catalog.facade';

const instantOf = (date: Date) => Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** The rows of one key, in the order they came. */
function grouped<R>(rows: readonly R[], keyOf: (row: R) => string): ReadonlyMap<string, R[]> {
  const groups = new Map<string, R[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [row]);
    else group.push(row);
  }
  return groups;
}

/**
 * The most changes since `from` that are loaded of one Offer, and of one unit's switch. Buyers' pages
 * ask for this, and a seller can write changes at will: a unit with more is left out, and its
 * neighbours in the batch are not.
 */
export const MAX_SALE_CHANGES = 200;

/**
 * {@link OnSaleSpansReader} on `catalog.offer_history` (the `listed` state after each change of the
 * Offer) and `catalog.offer_sell_unit_switches`. Of each history the rows since `from` and the last
 * one before it are loaded; PostgreSQL finds that one among the older rows. A history whose last state
 * is not the present one has a gap: that unit is left out too.
 */
export class PrismaOnSaleSpansReader implements OnSaleSpansReader {
  constructor(private readonly prisma: PrismaService) {}

  async read(
    market: MarketContext,
    keys: readonly SellUnitKey[],
    from: Temporal.Instant,
  ): Promise<OnSaleSpansMap> {
    const tx = this.prisma.tx(market);
    const { marketId } = market;
    const since = new Date(from.epochMilliseconds);
    const offerIds = [...new Set(keys.map((key) => key.offerId))];
    const variantIds = [...new Set(keys.map((key) => key.variantId))];
    const offers = await tx.catalogOffer.findMany({
      where: { marketId, id: { in: offerIds }, status: { not: 'deleted' } },
      select: { id: true, productId: true, listed: true },
    });
    const busyOffers = new Set(
      (
        await tx.catalogOfferHistory.groupBy({
          by: ['offerId'],
          where: {
            marketId,
            offerId: { in: offers.map((offer) => offer.id) },
            occurredAt: { gte: since },
          },
          having: { offerVersion: { _count: { gt: MAX_SALE_CHANGES } } },
        })
      ).map((row) => row.offerId),
    );
    const live = offers.map((offer) => offer.id).filter((id) => !busyOffers.has(id));
    if (live.length === 0) return new Map();
    const variants = await tx.catalogProductVariant.findMany({
      where: { marketId, id: { in: variantIds }, state: 'published' },
      select: { id: true, productId: true, publishedAt: true },
    });
    const lastListing = await tx.catalogOfferHistory.groupBy({
      by: ['offerId'],
      where: { marketId, offerId: { in: live }, occurredAt: { lt: since } },
      _max: { offerVersion: true },
    });
    const listing = grouped(
      await tx.catalogOfferHistory.findMany({
        where: {
          marketId,
          offerId: { in: live },
          OR: [
            { occurredAt: { gte: since } },
            ...lastListing.map((row) => ({
              offerId: row.offerId,
              offerVersion: row._max.offerVersion!,
            })),
          ],
        },
        select: { offerId: true, productId: true, listed: true, occurredAt: true },
        orderBy: [{ offerId: 'asc' }, { offerVersion: 'asc' }],
      }),
      (row) => row.offerId,
    );
    const units = new Map(
      (
        await tx.catalogOfferSellUnit.findMany({
          where: { marketId, offerId: { in: live }, variantId: { in: variantIds } },
          select: { offerId: true, variantId: true, selling: true },
        })
      ).map((row) => [`${row.offerId}:${row.variantId}`, row.selling]),
    );
    const lastSwitch = await tx.catalogOfferSellUnitSwitch.groupBy({
      by: ['offerId', 'variantId'],
      where: {
        marketId,
        offerId: { in: live },
        variantId: { in: variantIds },
        changedAt: { lt: since },
      },
      _max: { unitVersion: true },
    });
    const busySwitches = await tx.catalogOfferSellUnitSwitch.groupBy({
      by: ['offerId', 'variantId'],
      where: {
        marketId,
        offerId: { in: live },
        variantId: { in: variantIds },
        changedAt: { gte: since },
      },
      having: { unitVersion: { _count: { gt: MAX_SALE_CHANGES } } },
    });
    const switches = grouped(
      await tx.catalogOfferSellUnitSwitch.findMany({
        where: {
          marketId,
          offerId: { in: live },
          variantId: { in: variantIds },
          NOT: busySwitches.map(({ offerId, variantId }) => ({ offerId, variantId })),
          OR: [
            { changedAt: { gte: since } },
            ...lastSwitch.map((row) => ({
              offerId: row.offerId,
              variantId: row.variantId,
              unitVersion: row._max.unitVersion!,
            })),
          ],
        },
        select: { offerId: true, variantId: true, selling: true, changedAt: true },
        orderBy: [{ offerId: 'asc' }, { variantId: 'asc' }, { unitVersion: 'asc' }],
      }),
      (row) => `${row.offerId}:${row.variantId}`,
    );

    const offerOf = new Map(
      offers.filter(({ id }) => !busyOffers.has(id)).map((offer) => [offer.id, offer]),
    );
    const busyUnits = new Set(busySwitches.map((row) => `${row.offerId}:${row.variantId}`));
    const variantOf = new Map(variants.map((variant) => [variant.id, variant]));
    const answer = new Map<string, ReturnType<typeof spansOn>>();
    for (const key of keys) {
      const mapKey = sellUnitKey(key);
      const offer = offerOf.get(key.offerId);
      const variant = variantOf.get(key.variantId);
      if (offer === undefined || variant === undefined || busyUnits.has(mapKey)) continue;
      if (variant.productId !== offer.productId || variant.publishedAt === null) continue;
      const listed: OnOffStep[] = (listing.get(offer.id) ?? []).map((row) => ({
        at: instantOf(row.occurredAt),
        on: row.listed && row.productId === offer.productId,
      }));
      const selling: OnOffStep[] = [
        { at: from, on: true },
        ...(switches.get(mapKey) ?? []).map((row) => ({
          at: instantOf(row.changedAt),
          on: row.selling,
        })),
      ];
      if ((listed.at(-1)?.on ?? false) !== offer.listed) continue;
      if (selling.at(-1)!.on !== (units.get(mapKey) ?? true)) continue;
      const published = [{ from: instantOf(variant.publishedAt), to: null }];
      answer.set(
        mapKey,
        intersectSpans(published, intersectSpans(spansOn(listed, from), spansOn(selling, from))),
      );
    }
    return answer;
  }
}
