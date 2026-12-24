import { canonicalQuery, savedListPayloadParser, type ListDefinition } from '../../lists';
import { MEMBERSHIPS_MEMBER_VIEW, MEMBERSHIPS_SAVED_FILTER_SHARE } from '../contracts/permissions';
import type { ValueIssue } from '../domain/entitlements';
import { MEMBER_LIST_COLUMNS, MEMBER_LIST_VIEWS, MEMBER_SORT_KEYS } from '../domain/member-list';
import { MEMBER_FILTER_KEYS, parseMemberSelector } from './member-list-flow';

/**
 * The Members list as `lists` knows it: saved filters and chosen columns through the generic routes.
 * A saved filter is read by the list's own reader, so it is one the list accepts. A search is not
 * saved: it may hold a person's name.
 */
const MEMBERS: ListDefinition = {
  listKey: 'admin.memberships.members',
  population: 'admin',
  viewKey: MEMBERSHIPS_MEMBER_VIEW.key,
  shareKey: MEMBERSHIPS_SAVED_FILTER_SHARE.key,
  columns: MEMBER_LIST_COLUMNS,
  parsePayload: savedListPayloadParser({
    views: MEMBER_LIST_VIEWS,
    filterKeys: MEMBER_FILTER_KEYS,
    sorts: MEMBER_SORT_KEYS,
    read(query) {
      const fields: ValueIssue[] = [];
      if (query.q !== undefined) fields.push({ path: 'q', code: 'unknown' });
      const { filter } = parseMemberSelector({ ...query, q: undefined }, fields);
      return {
        fields,
        canonical: canonicalQuery({
          programId: filter.programId,
          planId: filter.planId,
          source: filter.source,
          untilFrom: filter.untilFrom,
          untilTo: filter.untilTo,
          minSpend: filter.minSpend,
          maxSpend: filter.maxSpend,
          minOrders: filter.minOrders === null ? null : String(filter.minOrders),
        }),
      };
    },
  }),
};

export const MEMBERSHIPS_LISTS: readonly ListDefinition[] = [MEMBERS];
