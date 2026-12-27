import { canonicalQuery, savedListPayloadParser, type ListDefinition } from '../../../lists';
import { SELLERS_SAVED_FILTER_SHARE } from '../../../sellers';
import { REPORTING_TAX_REPORT_SELLERS_VIEW } from '../../contracts/permissions';
import {
  readSellerTaxFilters,
  SELLER_TAX_FILTERS,
  SELLER_TAX_SEARCH_MAX,
  SELLER_TAX_SORTS,
  SELLER_TAX_VIEWS,
} from '../../domain/seller-tax-list';

/** The sellers' tax of Analytics > Tax. A saved filter holds no period: it is the page's own. */
const SELLER_TAX: ListDefinition = {
  listKey: 'admin.reporting.seller-tax',
  population: 'admin',
  viewKey: REPORTING_TAX_REPORT_SELLERS_VIEW.key,
  shareKey: SELLERS_SAVED_FILTER_SHARE.key,
  parsePayload: savedListPayloadParser({
    views: SELLER_TAX_VIEWS,
    filterKeys: SELLER_TAX_FILTERS,
    sorts: SELLER_TAX_SORTS,
    read(query) {
      const fields: { path: string; code: string }[] = [];
      const filters = readSellerTaxFilters(query, fields);
      const q = query['q']?.trim() ?? '';
      if (q.length > SELLER_TAX_SEARCH_MAX) fields.push({ path: 'q', code: 'format' });
      return { fields, canonical: canonicalQuery({ q: q === '' ? null : q, ...filters }) };
    },
  }),
};

export const REPORTING_LISTS: readonly ListDefinition[] = [SELLER_TAX];
