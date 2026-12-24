import {
  canonicalQuery,
  savedListPayloadParser,
  type ListDefinition,
  type ListQueryField,
} from '../../../lists';
import {
  SHIPPING_COURIER_INVOICE_VIEW,
  SHIPPING_SAVED_FILTER_SHARE,
} from '../../contracts/permissions';
import {
  INVOICE_LINE_SORTS,
  INVOICE_LINE_VIEWS,
  INVOICE_SORTS,
  INVOICE_VIEWS,
} from '../../domain/courier-invoice-list';
import {
  INVOICE_FILTER_KEYS,
  INVOICE_LINE_FILTER_KEYS,
  parseInvoiceFilter,
  parseInvoiceLineFilter,
} from '../courier-invoice-list-flow';

// The lists shipping registers with `lists`, so they have saved filters through the generic routes:
// the Invoices tab, and the lines of an invoice (one set of filters for every invoice). A saved value
// is read by the list's own reader, so it is exactly one the list accepts.

const guards = {
  population: 'admin',
  viewKey: SHIPPING_COURIER_INVOICE_VIEW.key,
  shareKey: SHIPPING_SAVED_FILTER_SHARE.key,
} as const;

/** The panel's date preset of the invoice's day (`last-7-days`), so a saved one keeps moving. */
const ISSUED_PRESET = /^[a-z][a-z0-9-]{0,31}$/;

const INVOICES: ListDefinition = {
  listKey: 'admin.shipping.courier-invoices',
  ...guards,
  parsePayload: savedListPayloadParser({
    views: INVOICE_VIEWS,
    filterKeys: [...INVOICE_FILTER_KEYS, 'issued'],
    sorts: INVOICE_SORTS,
    read({ issued = null, ...query }) {
      const fields: ListQueryField[] = [];
      if (issued !== null && !ISSUED_PRESET.test(issued)) {
        fields.push({ path: 'issued', code: 'format' });
      }
      const { text, fleet, issuedFrom, issuedTo, difference } = parseInvoiceFilter(query, fields);
      return {
        fields,
        canonical: canonicalQuery({ q: text, fleet, issuedFrom, issuedTo, issued, difference }),
      };
    },
  }),
};

const INVOICE_LINES: ListDefinition = {
  listKey: 'admin.shipping.courier-invoice-lines',
  ...guards,
  parsePayload: savedListPayloadParser({
    views: INVOICE_LINE_VIEWS,
    filterKeys: INVOICE_LINE_FILTER_KEYS,
    sorts: INVOICE_LINE_SORTS,
    read(query) {
      const fields: ListQueryField[] = [];
      const { text, kind, decision } = parseInvoiceLineFilter(query, fields);
      return { fields, canonical: canonicalQuery({ q: text, kind, decision }) };
    },
  }),
};

export const SHIPPING_LISTS: readonly ListDefinition[] = [INVOICES, INVOICE_LINES];
