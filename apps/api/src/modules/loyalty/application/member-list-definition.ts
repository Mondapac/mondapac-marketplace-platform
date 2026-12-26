import { canonicalQuery, savedListPayloadParser, type ListDefinition } from '../../lists';
import { LOYALTY_MEMBER_VIEW, LOYALTY_SAVED_FILTER_SHARE } from '../contracts/permissions';
import {
  POINTS_MEMBER_COLUMNS,
  POINTS_MEMBER_SORTS,
  POINTS_MEMBER_VIEWS,
} from '../domain/member-points';
import type { FieldIssue } from '../domain/rewards';
import { parseSelector, POINTS_MEMBER_FILTER_KEYS } from './member-list-flow';

/**
 * The members list as `lists` knows it: saved filters and chosen columns through the generic routes. A
 * saved filter is read by the list's own reader. A search is not saved: it may hold a person's name.
 */
const MEMBERS: ListDefinition = {
  listKey: 'admin.loyalty.members',
  population: 'admin',
  viewKey: LOYALTY_MEMBER_VIEW.key,
  shareKey: LOYALTY_SAVED_FILTER_SHARE.key,
  columns: POINTS_MEMBER_COLUMNS,
  parsePayload: savedListPayloadParser({
    views: POINTS_MEMBER_VIEWS,
    filterKeys: POINTS_MEMBER_FILTER_KEYS,
    sorts: POINTS_MEMBER_SORTS,
    read(query) {
      const fields: FieldIssue[] = [];
      if (query.q !== undefined) fields.push({ path: 'q', code: 'unknown' });
      const filter = parseSelector({ ...query, q: undefined }, fields);
      return {
        fields,
        canonical: canonicalQuery({
          minPoints: filter.minPoints,
          maxPoints: filter.maxPoints,
          minPending: filter.minPending,
          joinedFrom: filter.joinedFrom,
          joinedTo: filter.joinedTo,
        }),
      };
    },
  }),
};

export const LOYALTY_LISTS: readonly ListDefinition[] = [MEMBERS];
