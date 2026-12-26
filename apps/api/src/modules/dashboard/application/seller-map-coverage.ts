import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { MAX_ACTIVE_OFFER_SELLER_IDS } from '../../catalog';
import type { SellerMapSeller } from '../../sellers';
import { bandOf, nearestTo, type CoverageBand } from '../domain/seller-map-coverage';
import type { MapPoint } from '../domain/seller-map-geography';
import type { MapScope } from '../domain/seller-map-places';
import { section } from './kpi-section';
import type { SellerMapMarket } from './ports/seller-map-source';
import type { SellerMapDependencies, SellerMapFailure } from './seller-map-flow';
import { readAll } from './seller-map-reasons';

export interface CoveredPostcode {
  readonly postcode: string;
  readonly centre: MapPoint;
  /** To the nearest postcode with such a seller, 0 for its own; null when there is none anywhere. */
  readonly distance: number | null;
  readonly band: CoverageBand;
}

export interface CoverageOfScope {
  /** Every postcode of the scope with a shape, by its number. */
  readonly postcodes: readonly CoveredPostcode[];
  /** The postcodes, here or close by, whose sellers cover some of the scope. */
  readonly from: readonly { readonly postcode: string; readonly centre: MapPoint }[];
}

/** Coverage is a view of a service area: a wider one would name every postcode of the country. */
export function areaScope(
  { geography }: SellerMapMarket,
  scope: MapScope,
): Result<true, SellerMapFailure> {
  const refuse = (path: string, code: string) =>
    err({ code: 'validation.failed' as const, fields: [{ path, code }] });
  if (scope.area === null) return refuse('area', 'required');
  return geography.has(scope) ? ok(true) : refuse('area', 'unknown');
}

/**
 * How far each postcode of a service area is from the nearest approved seller with an active Offer, now.
 * A seller outside the area covers it too. `catalog` asks its own key for the Offers. A read that
 * fails fails the whole: a distance worked out without some sellers would call a covered place empty.
 */
export async function readCoverage(
  deps: SellerMapDependencies,
  context: CallContext,
  { geography, settings }: SellerMapMarket,
  scope: MapScope,
  /** Those that carry the business activity asked for. */
  sellers: readonly SellerMapSeller[],
): Promise<Result<CoverageOfScope, SellerMapFailure>> {
  const { unit, far } = settings.coverage;
  const placed = sellers.flatMap(({ sellerId, standing, inActivity, postcode }) => {
    const centre = postcode === null ? null : geography.centreOf(postcode);
    return standing === 'approved' && inActivity && centre !== null
      ? [{ sellerId, postcode: postcode!, centre }]
      : [];
  });
  const offers = await section('seller-map-coverage', deps.timeoutMs, () =>
    readAll(
      placed.map(({ sellerId }) => sellerId),
      MAX_ACTIVE_OFFER_SELLER_IDS,
      (some) => deps.catalog.activeOfferCounts(context, some),
    ),
  );
  if (offers === null) return err({ code: 'access.denied' });
  if (offers.status === 'error') return err({ code: 'access.unavailable' });

  const points = new Map<string, MapPoint>();
  for (const { sellerId, postcode, centre } of placed) {
    if ((offers.value.get(sellerId) ?? 0) > 0) points.set(postcode, centre);
  }
  const nearest = nearestTo([...points.values()], unit);
  const postcodes = geography.postcodesOf(scope).map(({ postcode, centre }) => {
    const distance = nearest(centre);
    return { postcode, centre, distance, band: bandOf(distance, settings.coverage) };
  });
  const toScope = nearestTo(
    postcodes.map(({ centre }) => centre),
    unit,
  );
  const from = [...points]
    .filter(([, centre]) => (toScope(centre) ?? Infinity) <= far)
    .map(([postcode, centre]) => ({ postcode, centre }))
    .sort((a, b) => (a.postcode < b.postcode ? -1 : 1));
  return ok({ postcodes, from });
}
