import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  listPage,
  pageWindow,
  type ListPage,
  type ListQuery,
} from '../../../../platform/list-query';
import { SELLERS_BUSINESS_DETAILS_VIEW } from '../../../sellers';
import {
  selectMapPostcodes,
  type MapPostcodeRows,
  type MapPostcodeSelection,
} from '../map-postcode-list';
import { type MapPostcodeListRow, type MapPostcodeSort } from '../../domain/map-postcodes';
import {
  SELLER_MAP_KEYS,
  type SellerMapDependencies,
  type SellerMapFailure,
} from '../seller-map-flow';

export interface ListMapPostcodesInput extends MapPostcodeSelection {
  readonly query: ListQuery<MapPostcodeSort>;
}

export interface MapPostcodePage extends Omit<MapPostcodeRows, 'rows'> {
  readonly page: ListPage<MapPostcodeListRow>;
}

/**
 * `dashboard.list-map-postcodes` (seller map PR 6): the postcodes of a service area, page by page. Rule:
 * the keys of the map and `sellers.business-details.view`; the distance also needs
 * `catalog.product.view`, the sales their own keys as in the totals.
 */
export class ListMapPostcodes extends UseCase<
  ListMapPostcodesInput,
  MapPostcodePage,
  SellerMapFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'dashboard.list-map-postcodes',
    rule: { kind: 'permissions', allOf: [...SELLER_MAP_KEYS, SELLERS_BUSINESS_DETAILS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerMapDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { query, ...selection }: ListMapPostcodesInput,
  ): Promise<Result<MapPostcodePage, SellerMapFailure>> {
    const selected = await selectMapPostcodes(this.deps, context, selection);
    if (!selected.ok) return selected;
    const { rows, ...about } = selected.value;
    const { offset, limit } = pageWindow(query);
    return ok({
      ...about,
      page: listPage(rows.slice(offset, offset + limit), query, rows.length),
    });
  }
}
