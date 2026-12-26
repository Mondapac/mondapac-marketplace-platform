import { LISTS_AUDIT_LIST_KEYS } from '../../../lists/domain/audit';
import { ListMapPostcodes } from '../use-cases/list-map-postcodes.use-case';
import { DASHBOARD_LISTS } from './list-definitions';

const LIST = DASHBOARD_LISTS[0]!;
const SAVED = { v: 1, view: 'far', filters: {}, sort: 'distance', direction: 'desc' };

describe('the saved filters of the postcodes of the seller map', () => {
  it('are guarded by a key the list checks, and are in the audit words', () => {
    expect(ListMapPostcodes.access.rule).toMatchObject({
      allOf: expect.arrayContaining([LIST.viewKey]) as unknown,
    });
    expect(LISTS_AUDIT_LIST_KEYS as readonly string[]).toContain(LIST.listKey);
  });

  it('keep a document the list accepts', () => {
    const saved = {
      ...SAVED,
      filters: {
        activityId: '01990000-0000-7000-8000-0000000000ac',
        band: 'far',
        council: 'z-1',
      },
    };
    expect(LIST.parsePayload(saved)).toEqual({ ok: true, value: saved });
  });

  it.each([
    // A typed postcode is kept nowhere (ADR-0074 decision 7.2).
    [{ ...SAVED, q: '4113' }],
    [{ ...SAVED, view: 'near' }],
    [{ ...SAVED, sort: 'name' }],
    [{ ...SAVED, filters: { band: '4113' } }],
    [{ ...SAVED, filters: { area: 'greater-brisbane' } }],
    [{ ...SAVED, filters: { council: 'West Zed' } }],
  ])('refuse %j', (payload) => {
    expect(LIST.parsePayload(payload).ok).toBe(false);
  });
});
