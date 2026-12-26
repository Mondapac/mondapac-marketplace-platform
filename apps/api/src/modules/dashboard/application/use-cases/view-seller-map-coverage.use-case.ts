import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_PRODUCT_VIEW } from '../../../catalog';
import { SELLERS_BUSINESS_DETAILS_VIEW } from '../../../sellers';
import type { CoverageBand, CoverageSettings } from '../../domain/seller-map-coverage';
import type { MapPoint } from '../../domain/seller-map-geography';
import type { MapScope } from '../../domain/seller-map-places';
import { areaScope, readCoverage, type CoveredPostcode } from '../seller-map-coverage';
import {
  openMap,
  SELLER_MAP_KEYS,
  sellersRefusal,
  type SellerMapDependencies,
  type SellerMapFailure,
} from '../seller-map-flow';
import { councilNameOf } from './view-seller-map-totals.use-case';

/** The keys of anything that says how far a postcode is from a seller, besides those of the page. */
export const MAP_COVERAGE_KEYS = [
  ...SELLER_MAP_KEYS,
  SELLERS_BUSINESS_DETAILS_VIEW.key,
  CATALOG_PRODUCT_VIEW.key,
] as const;

export interface SellerMapCoverageInput {
  readonly scope: MapScope;
  readonly activityId: string | null;
}

export interface SellerMapCoverage {
  readonly scope: MapScope;
  readonly distances: CoverageSettings;
  /** How many postcodes of the area are in each band. */
  readonly bands: Readonly<Record<CoverageBand, number>>;
  readonly postcodes: readonly (CoveredPostcode & { readonly council: string | null })[];
  readonly from: readonly { readonly postcode: string; readonly centre: MapPoint }[];
}

/**
 * `dashboard.view-seller-map-coverage` (seller map PR 6, ADR-0074): how far each postcode of a service
 * area is from the nearest approved seller with an active Offer, of one business activity or of any, as
 * of now. It says where sellers are by postcode and that they have products, so it needs those two
 * keys whole: without one there is no part of it to show.
 */
export class ViewSellerMapCoverage extends UseCase<
  SellerMapCoverageInput,
  SellerMapCoverage,
  SellerMapFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dashboard.view-seller-map-coverage',
    rule: { kind: 'permissions', allOf: MAP_COVERAGE_KEYS },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerMapDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { scope, activityId }: SellerMapCoverageInput,
  ): Promise<Result<SellerMapCoverage, SellerMapFailure>> {
    // Coverage has no period: it is the state of now.
    const opened = await openMap(this.deps, context, '30d');
    if (!opened.ok) return opened;
    const { map } = opened.value;
    const valid = areaScope(map, scope);
    if (!valid.ok) return valid;
    const read = await this.deps.sellers.sellerMapSellers(context, { activityId });
    if (!read.ok) return err(sellersRefusal(read.error));
    const coverage = await readCoverage(this.deps, context, map, scope, read.value.sellers);
    if (!coverage.ok) return coverage;
    const { postcodes, from } = coverage.value;
    const bands = { near: 0, between: 0, far: 0 };
    for (const { band } of postcodes) bands[band] += 1;
    return ok({
      scope,
      distances: map.settings.coverage,
      bands,
      postcodes: postcodes.map((one) => ({ ...one, council: councilNameOf(map, one.postcode) })),
      from,
    });
  }
}
