import { closedListPayloadParser, SAVED_DATE_PRESETS, type ListDefinition } from '../../../lists';
import {
  PAYMENTS_CONNECTED_ACCOUNT_VIEW,
  PAYMENTS_SAVED_FILTER_SHARE,
  PAYMENTS_STRIPE_EVENT_VIEW,
} from '../../contracts/permissions';
import { ACCOUNT_STATUSES } from '../../domain/connected-account';
import {
  ACCOUNT_REQUIREMENT_FILTERS,
  ACCOUNT_SORT_KEYS,
  ACCOUNT_WAITING_FILTERS,
} from '../../domain/connected-account-list';
import {
  STRIPE_EVENT_KINDS,
  STRIPE_EVENT_SORT_KEYS,
  STRIPE_EVENT_VIEWS,
} from '../../domain/stripe-event-list';

// The lists payments registers with `lists` (super list phase 4, PR10) so they have saved filters
// through the generic routes: the admin Stripe events list and the Seller accounts list (22). Its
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

/** The admin list of Stripe events that need a person (accounting 1.5). */
const STRIPE_EVENTS: ListDefinition = {
  listKey: 'admin.payments.stripe-events',
  population: 'admin',
  viewKey: PAYMENTS_STRIPE_EVENT_VIEW.key,
  shareKey: PAYMENTS_SAVED_FILTER_SHARE.key,
  parsePayload: closedListPayloadParser({
    views: STRIPE_EVENT_VIEWS,
    defaultView: 'attention',
    filters: [
      ['kind', { kind: 'word', values: STRIPE_EVENT_KINDS }],
      ['received', { kind: 'word', values: SAVED_DATE_PRESETS }],
    ],
    sorts: STRIPE_EVENT_SORT_KEYS,
  }),
};

export const PAYMENTS_LISTS: readonly ListDefinition[] = [CONNECTED_ACCOUNTS, STRIPE_EVENTS];
