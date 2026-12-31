import {
  SECURITY_AUDIT_LOG_SAVED_FILTER_SHARE,
  SECURITY_AUDIT_LOG_VIEW,
} from '../contracts/permissions';
import { SECURITY_AUDIT_LOG_LISTS } from './audit-log-saved-filter-list';

const [list] = SECURITY_AUDIT_LOG_LISTS;
const parse = (filters: unknown, extra: object = {}) =>
  list!.parsePayload({
    v: 1,
    view: 'money',
    filters,
    sort: 'occurred',
    direction: 'desc',
    ...extra,
  });
const ID = '01990000-0000-7000-8000-000000000001';

describe('Activity list saved filters', () => {
  it('registers under the view key, with a protected share key of its own', () => {
    expect(list).toMatchObject({
      listKey: 'admin.security.audit-log',
      population: 'admin',
      viewKey: SECURITY_AUDIT_LOG_VIEW.key,
      shareKey: 'security.audit-log-saved-filter.share',
    });
    expect(SECURITY_AUDIT_LOG_SAVED_FILTER_SHARE.protected).toBe(true);
  });

  it('keeps codes, ids and days', () => {
    const filters = {
      when: 'last-30-days',
      actor: ID,
      actorType: 'account',
      area: 'money',
      module: 'commission-payouts',
      action: 'wallet.admin-credit.issued',
      seller: ID,
      targetType: 'sellers.seller',
      target: ID,
      request: 'request-0001',
    };
    expect(parse(filters)).toEqual({
      ok: true,
      value: { v: 1, view: 'money', filters, sort: 'occurred', direction: 'desc' },
    });
    expect(parse({ when: '2026-12-01..2026-12-31' }).ok).toBe(true);
  });

  it.each([
    ['when', 'next-year'],
    ['when', '2026-12-31..2026-12-01'],
    ['when', '2026-02-30..2026-03-01'],
    ['actor', 'Sara'],
    ['actorType', 'staff'],
    ['area', 'elsewhere'],
    ['module', 'two words'],
    ['action', 'A.b'],
    ['target', 'a person typed this'],
    ['request', 'short'],
  ])('refuses %s=%s', (path, value) => {
    expect(parse({ [path]: value })).toEqual({
      ok: false,
      error: {
        code: 'validation.failed',
        fields: [{ path: `payload.filters.${path}`, code: 'value' }],
      },
    });
  });

  it('never keeps the search text', () => {
    expect(parse({}, { q: 'MP-7K3D-9QXA' }).ok).toBe(false);
  });
});
