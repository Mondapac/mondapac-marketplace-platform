import {
  SHIPPING_COURIER_INVOICE_VIEW,
  SHIPPING_SAVED_FILTER_SHARE,
} from '../../contracts/permissions';
import { ListCourierInvoiceLines } from '../use-cases/list-courier-invoice-lines.use-case';
import { ListCourierInvoices } from '../use-cases/list-courier-invoices.use-case';
import { SHIPPING_LISTS } from './list-definitions';

// The saved-filter documents of the courier invoice lists: closed, versioned, read by the lists' own
// readers and guarded by the key of the lists.

const INVOICES = SHIPPING_LISTS[0]!;
const LINES = SHIPPING_LISTS[1]!;
const SAVED = { v: 1, view: 'all', sort: 'issued', direction: 'desc' };

describe('the saved filters of the courier invoice lists', () => {
  it('are guarded by the key the lists check and shared with the module key', () => {
    expect(SHIPPING_LISTS.map(({ listKey }) => listKey)).toEqual([
      'admin.shipping.courier-invoices',
      'admin.shipping.courier-invoice-lines',
    ]);
    for (const list of SHIPPING_LISTS) {
      expect(list).toMatchObject({
        population: 'admin',
        viewKey: SHIPPING_COURIER_INVOICE_VIEW.key,
        shareKey: SHIPPING_SAVED_FILTER_SHARE.key,
      });
    }
    for (const { access } of [ListCourierInvoices, ListCourierInvoiceLines]) {
      expect(access.rule).toEqual({ kind: 'permissions', allOf: [INVOICES.viewKey] });
    }
  });

  it('keep a document the list accepts', () => {
    const invoices = {
      ...SAVED,
      view: 'not-finished',
      q: 'UD',
      filters: { fleet: 'uber_direct', issuedFrom: '2026-12-01', difference: 'over' },
    };
    expect(INVOICES.parsePayload(invoices)).toEqual({ ok: true, value: invoices });
    const moving = { ...SAVED, filters: { issued: 'last-7-days' } };
    expect(INVOICES.parsePayload(moving)).toEqual({ ok: true, value: moving });
    const lines = {
      v: 1,
      view: 'problems',
      filters: { kind: 'waiting', decision: 'none' },
      sort: 'billed',
      direction: 'asc',
    };
    expect(LINES.parsePayload(lines)).toEqual({ ok: true, value: lines });
  });

  it.each([
    [{ ...SAVED, view: 'open' }, 'payload.view', 'value'],
    [{ ...SAVED, sort: 'fleet' }, 'payload.sort', 'value'],
    [{ ...SAVED, filters: { page: '2' } }, 'payload.filters.page', 'unknown'],
    [{ ...SAVED, filters: { fleet: 'nobody' } }, 'payload.filters.fleet', 'value'],
    [{ ...SAVED, filters: { issuedTo: 'today' } }, 'payload.filters.issuedTo', 'format'],
    [{ ...SAVED, filters: { issued: 'Last 7' } }, 'payload.filters.issued', 'format'],
  ])('refuse %j', (payload, path, code) => {
    expect(INVOICES.parsePayload(payload)).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path, code }] },
    });
  });
});
