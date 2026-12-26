import { PAYMENTS_LISTS } from './list-definitions';
import {
  PAYMENTS_CONNECTED_ACCOUNT_VIEW,
  PAYMENTS_SAVED_FILTER_SHARE,
} from '../../contracts/permissions';
import { AdminListConnectedAccounts } from '../use-cases/admin-list-connected-accounts.use-case';

// The saved-filter document of the admin Seller accounts list (super list phase 4, PR10): closed
// and versioned, in the words of the list's filter panel, with its status tab as the view.

const ID = '01990000-0000-7000-8000-00000000B001';
const [LIST] = PAYMENTS_LISTS;
if (LIST === undefined) throw new Error('missing list');
const fieldsOf = (result: ReturnType<typeof LIST.parsePayload>) =>
  result.ok ? null : result.error.fields;
const BASE = { v: 1, sort: 'created', direction: 'desc' } as const;

describe('the payments saved-filter list', () => {
  it('is guarded by the key the list use case checks and shared with the module key', () => {
    expect(LIST.listKey).toBe('admin.payments.connected-accounts');
    expect(LIST.population).toBe('admin');
    expect(LIST.viewKey).toBe(PAYMENTS_CONNECTED_ACCOUNT_VIEW.key);
    expect(AdminListConnectedAccounts.access.rule).toEqual({
      kind: 'permissions',
      allOf: [LIST.viewKey],
    });
    expect(LIST.shareKey).toBe(PAYMENTS_SAVED_FILTER_SHARE.key);
  });

  it('keeps the status tab as the view and the date as a preset', () => {
    const document = {
      ...BASE,
      view: 'restricted',
      filters: { ready: 'no', requirements: 'past-due', waiting: 'paused', created: 'last-month' },
    };
    expect(LIST.parsePayload(document)).toEqual({ ok: true, value: document });
    // A document that names no view opens on All.
    expect(LIST.parsePayload({ v: 1 })).toEqual({ ok: true, value: { v: 1, view: 'all' } });
  });

  it.each([
    [{ view: 'closed' }, 'payload.view', 'value'],
    [{ paging: 'pages' }, 'payload.paging', 'unknown'],
    [{ q: 'Corner Store' }, 'payload.q', 'unknown'],
    [{ filters: { status: 'enabled' } }, 'payload.filters.status', 'unknown'],
    [{ filters: { sellerId: ID } }, 'payload.filters.sellerId', 'unknown'],
    [{ v: '1' }, 'payload.v', 'value'],
    [{ sort: 'amount' }, 'payload.sort', 'value'],
    [{ direction: 'DESC' }, 'payload.direction', 'value'],
    [{ filters: { ready: 'true' } }, 'payload.filters.ready', 'value'],
    [{ filters: { requirements: 'soon' } }, 'payload.filters.requirements', 'value'],
    [{ filters: { created: '2026-11-01' } }, 'payload.filters.created', 'value'],
  ])('refuses a document the panel cannot open (%#)', (part, path, code) => {
    expect(fieldsOf(LIST.parsePayload({ ...BASE, ...part }))).toEqual([{ path, code }]);
  });
});
