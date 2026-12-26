import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MAP_STATUSES, type MapStatus } from '../../../sellers';
import type { CoverageSettings } from '../../domain/seller-map-coverage';
import { NOT_SELLING_REASONS, type NotSellingReason } from '../../domain/seller-map-reasons';
import {
  openMap,
  SELLER_MAP_KEYS,
  type SellerMapDependencies,
  type SellerMapFailure,
} from '../seller-map-flow';

/** The map filters the Sellers list offers this viewer, in the words of the Market. */
export interface MapFilterOptions {
  /** Null, with no region, in a Market without regions. */
  readonly regionLabel: string | null;
  readonly regions: readonly { readonly code: string; readonly name: string }[];
  /** Null when the viewer may not filter by postcode. */
  readonly postcodeLabel: string | null;
  /** Null as above, and while the Market's councils are not known. */
  readonly councilLabel: string | null;
  /** The two distances of the Coverage view, and their unit. */
  readonly coverage: CoverageSettings;
  readonly statuses: readonly MapStatus[];
  /** Empty when the viewer may not see who is not selling. */
  readonly reasons: readonly NotSellingReason[];
  /** The Market's switch: the panel sends its token to the browser only when it is on. */
  readonly mapboxEnabled: boolean;
}

/**
 * `dashboard.view-map-filters` (seller map PR 4): which of the map's filters the viewer may use. It
 * reads no seller. A Market without a map answers `seller-map.not-available`.
 */
export class ViewMapFilters extends UseCase<
  Record<string, never>,
  MapFilterOptions,
  SellerMapFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dashboard.view-map-filters',
    rule: { kind: 'permissions', allOf: SELLER_MAP_KEYS },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerMapDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<MapFilterOptions, SellerMapFailure>> {
    const opened = await openMap(this.deps, context, '30d');
    if (!opened.ok) return opened;
    const { viewer, map } = opened.value;
    const { regionLabel, regionNames, postcodeLabel, councilLabel, coverage, mapboxEnabled } =
      map.settings;
    return ok({
      mapboxEnabled,
      regionLabel,
      regions: [...regionNames].map(([code, name]) => ({ code, name })),
      postcodeLabel: viewer.postcodes ? postcodeLabel : null,
      councilLabel: viewer.postcodes ? councilLabel : null,
      coverage,
      statuses: MAP_STATUSES.filter(
        (status) => viewer.orders || (status !== 'selling' && status !== 'not-selling'),
      ),
      reasons: NOT_SELLING_REASONS.filter(
        (reason) =>
          viewer.orders && (viewer.products || (reason !== 'no-product' && reason !== 'no-order')),
      ),
    });
  }
}
