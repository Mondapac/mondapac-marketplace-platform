import { closedListPayloadParser, SAVED_DATE_PRESETS, type ListDefinition } from '../../../lists';
import {
  PAYMENTS_CONNECTED_ACCOUNT_VIEW,
  PAYMENTS_SAVED_FILTER_SHARE,
} from '../../contracts/permissions';
import { ACCOUNT_STATUSES } from '../../domain/connected-account';
import {
  ACCOUNT_REQUIREMENT_FILTERS,
  ACCOUNT_SORT_KEYS,
  ACCOUNT_WAITING_FILTERS,
} from '../../domain/connected-account-list';

// The list payments registers with `lists` (super list phase 4, PR10) so it has saved filters
// through the generic routes: the admin Seller accounts list (22, the connected accounts). Its
// tabs are the account statuses, saved as the view. A document holds the words of the filter
// panel; the date is a relative preset, and search text is never saved. The keys are the ones that
// guard the list.

const CONNECTED_ACCOUNTS: ListDefinition = {
  listKey: 'admin.payments.connected-accounts',
  population: 'admin',
  viewKey: PAYMENTS_CONNECTED_ACCOUNT_VIEW.key,
  shareKey: PAYMENTS_SAVED_FILTER_SHARE.key,
  parsePayload: closedListPayloadParser({
    views: ['all', ...ACCOUNT_STATUSES],
    defaultView: 'all',
    filters: [
      ['ready', { kind: 'word', values: ['yes', 'no'] }],
      ['requirements', { kind: 'word', values: ACCOUNT_REQUIREMENT_FILTERS }],
      ['waiting', { kind: 'word', values: ACCOUNT_WAITING_FILTERS }],
      ['created', { kind: 'word', values: SAVED_DATE_PRESETS }],
    ],
    sorts: ACCOUNT_SORT_KEYS,
  }),
};

export const PAYMENTS_LISTS: readonly ListDefinition[] = [CONNECTED_ACCOUNTS];
