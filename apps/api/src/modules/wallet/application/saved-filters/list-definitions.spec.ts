import { WALLET_LISTS } from './list-definitions';
import { WALLET_CREDIT_VIEW, WALLET_SAVED_FILTER_SHARE } from '../../contracts/permissions';
import { ListAdminCreditRequests } from '../use-cases/list-admin-credit-requests.use-case';

// The saved-filter document of the admin Credit requests list (super list phase 4, PR10): closed
// and versioned, in the words of the list's filter panel; `requestedBy=me` stays `me`, so a shared filter means whoever opens it.

const ID = '01990000-0000-7000-8000-00000000C001';
const [LIST] = WALLET_LISTS;
if (LIST === undefined) throw new Error('missing list');
const fieldsOf = (result: ReturnType<typeof LIST.parsePayload>) =>
  result.ok ? null : result.error.fields;
const BASE = { v: 1, view: 'all', sort: 'requested', direction: 'desc' } as const;

describe('the wallet saved-filter list', () => {
  it('is guarded by the key the list use case checks and shared with the module key', () => {
    expect(LIST.listKey).toBe('admin.wallet.credit-requests');
    expect(LIST.population).toBe('admin');
    expect(LIST.viewKey).toBe(WALLET_CREDIT_VIEW.key);
    expect(ListAdminCreditRequests.access.rule).toEqual({
      kind: 'permissions',
      allOf: [LIST.viewKey],
    });
    expect(LIST.shareKey).toBe(WALLET_SAVED_FILTER_SHARE.key);
  });

  it('keeps the words of the filter panel, with `me` kept as the word', () => {
    const document = {
      ...BASE,
      view: 'decided',
      filters: {
        status: 'approved',
        reason: 'goodwill',
        approvalReason: 'daily-cap',
        requestedBy: 'me',
        requested: 'last-30-days',
      },
    };
    expect(LIST.parsePayload(document)).toEqual({ ok: true, value: document });
    // A document that names no view opens where the list does.
    expect(LIST.parsePayload({ v: 1 })).toEqual({ ok: true, value: { v: 1, view: 'pending' } });
  });

  it.each([
    [{ limit: 20 }, 'payload.limit', 'unknown'],
    [{ q: ID }, 'payload.q', 'unknown'],
    [{ v: 0 }, 'payload.v', 'value'],
    [{ view: 'open' }, 'payload.view', 'value'],
    [{ sort: 'created' }, 'payload.sort', 'value'],
    [{ filters: { view: 'all' } }, 'payload.filters.view', 'unknown'],
    [{ filters: { reason: 'gift' } }, 'payload.filters.reason', 'value'],
    // An account id never goes into a filter others can open: only the word `me`.
    [{ filters: { requestedBy: ID } }, 'payload.filters.requestedBy', 'value'],
    [{ filters: { minAmount: '100' } }, 'payload.filters.minAmount', 'unknown'],
    [{ filters: { requested: 'last-year' } }, 'payload.filters.requested', 'value'],
    [{ view: 'granted', filters: { status: 'pending' } }, 'payload.filters.status', 'outside-view'],
  ])('refuses a document the panel cannot open (%#)', (part, path, code) => {
    expect(fieldsOf(LIST.parsePayload({ ...BASE, ...part }))).toEqual([{ path, code }]);
  });
});
