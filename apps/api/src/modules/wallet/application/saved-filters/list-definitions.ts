import { closedListPayloadParser, SAVED_DATE_PRESETS, type ListDefinition } from '../../../lists';
import { WALLET_CREDIT_VIEW, WALLET_SAVED_FILTER_SHARE } from '../../contracts/permissions';
import {
  ADMIN_CREDIT_REASONS,
  ADMIN_CREDIT_STATUSES,
  APPROVAL_REASONS,
} from '../../domain/admin-credit';
import {
  CREDIT_LIST_VIEWS,
  CREDIT_SORT_KEYS,
  CREDIT_VIEW_STATUSES,
} from '../../domain/admin-credit-list';

// The list wallet registers with `lists` (super list phase 4, PR10) so it has saved filters
// through the generic routes: the admin Credit requests list (24). A document holds the words of
// the filter panel: the date is a relative preset, and "requested by" is only `me`, which means
// whoever opens the filter. Search text and account ids are never saved. The keys are the ones
// that guard the list.

const CREDIT_REQUESTS: ListDefinition = {
  listKey: 'admin.wallet.credit-requests',
  population: 'admin',
  viewKey: WALLET_CREDIT_VIEW.key,
  shareKey: WALLET_SAVED_FILTER_SHARE.key,
  parsePayload: closedListPayloadParser({
    views: CREDIT_LIST_VIEWS,
    // The list's own default view.
    defaultView: 'pending',
    filters: [
      ['status', { kind: 'word', values: ADMIN_CREDIT_STATUSES }],
      ['reason', { kind: 'word', values: ADMIN_CREDIT_REASONS }],
      ['approvalReason', { kind: 'word', values: APPROVAL_REASONS }],
      ['requestedBy', { kind: 'word', values: ['me'] }],
      ['requested', { kind: 'word', values: SAVED_DATE_PRESETS }],
    ],
    sorts: CREDIT_SORT_KEYS,
    check: ({ view, filters }) => {
      const statuses: readonly string[] =
        CREDIT_VIEW_STATUSES[view as keyof typeof CREDIT_VIEW_STATUSES] ?? ADMIN_CREDIT_STATUSES;
      const status = filters?.['status'];
      // The list refuses a status its view does not show.
      return typeof status === 'string' && !statuses.includes(status)
        ? [{ path: 'payload.filters.status', code: 'outside-view' }]
        : [];
    },
  }),
};

export const WALLET_LISTS: readonly ListDefinition[] = [CREDIT_REQUESTS];
