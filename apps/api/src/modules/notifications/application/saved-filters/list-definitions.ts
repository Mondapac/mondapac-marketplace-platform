import {
  canonicalQuery,
  savedListPayloadParser,
  type ListDefinition,
  type ListQueryField,
} from '../../../lists';
import {
  NOTIFICATIONS_MAIL_TEXT_EDIT,
  NOTIFICATIONS_MAIL_TEXT_VIEW,
} from '../../contracts/permissions';
import {
  MAIL_TEXT_FILTER_KEYS,
  MAIL_TEXT_SORTS,
  MAIL_TEXT_VIEWS,
  readMailTextSelector,
} from '../mail-text-list-flow';

// The admin Emails list has saved filters through the generic routes of `lists`. A saved value goes through
// the list's own reading, so it is one the list accepts. Sharing with everyone needs the key that edits the
// texts; a saved filter changes no text.
const MAIL_TEXT_LIST: ListDefinition = {
  listKey: 'admin.notifications.mail-texts',
  population: 'admin',
  viewKey: NOTIFICATIONS_MAIL_TEXT_VIEW.key,
  shareKey: NOTIFICATIONS_MAIL_TEXT_EDIT.key,
  parsePayload: savedListPayloadParser({
    views: MAIL_TEXT_VIEWS,
    filterKeys: MAIL_TEXT_FILTER_KEYS,
    sorts: MAIL_TEXT_SORTS,
    read(query) {
      const fields: ListQueryField[] = [];
      // The view is saved beside the filters, not among them.
      const selector = { ...readMailTextSelector(query, fields), view: null };
      return { fields, canonical: canonicalQuery(selector) };
    },
  }),
};

export const NOTIFICATIONS_LISTS: readonly ListDefinition[] = [MAIL_TEXT_LIST];
