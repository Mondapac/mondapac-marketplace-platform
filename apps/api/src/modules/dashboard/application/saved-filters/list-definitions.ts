import {
  canonicalQuery,
  savedListPayloadParser,
  type ListDefinition,
  type ListQueryField,
} from '../../../lists';
import { SELLERS_BUSINESS_DETAILS_VIEW, SELLERS_SAVED_FILTER_SHARE } from '../../../sellers';
import {
  MAP_POSTCODE_FILTERS,
  MAP_POSTCODE_SORTS,
  MAP_POSTCODE_VIEWS,
  readPostcodeFilters,
} from '../../domain/map-postcodes';

/**
 * The postcodes of a service area (seller map PR 6). A saved filter holds no area, no period and no
 * search: a typed postcode is kept nowhere (ADR-0074 decision 7.2).
 */
const SELLER_MAP_POSTCODES: ListDefinition = {
  listKey: 'admin.dashboard.seller-map-postcodes',
  population: 'admin',
  viewKey: SELLERS_BUSINESS_DETAILS_VIEW.key,
  shareKey: SELLERS_SAVED_FILTER_SHARE.key,
  parsePayload: savedListPayloadParser({
    views: MAP_POSTCODE_VIEWS,
    filterKeys: MAP_POSTCODE_FILTERS,
    sorts: MAP_POSTCODE_SORTS,
    read(query) {
      const fields: ListQueryField[] = [];
      const filters = readPostcodeFilters(query, fields);
      if (query['q'] !== undefined) fields.push({ path: 'q', code: 'unknown' });
      return { fields, canonical: canonicalQuery({ ...filters }) };
    },
  }),
};

export const DASHBOARD_LISTS: readonly ListDefinition[] = [SELLER_MAP_POSTCODES];
