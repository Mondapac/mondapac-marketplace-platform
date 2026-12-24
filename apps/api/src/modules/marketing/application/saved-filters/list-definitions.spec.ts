import { LISTS_AUDIT_LIST_KEYS } from '../../../lists/domain/audit';
import { MARKETING_CAMPAIGN_MANAGE, MARKETING_CAMPAIGN_VIEW } from '../../contracts/permissions';
import { ListCampaigns } from '../use-cases/list-campaigns.use-case';
import { MARKETING_LISTS } from './list-definitions';

const LIST = MARKETING_LISTS[0]!;
const SAVED = { v: 1, view: 'all', sort: 'starts', direction: 'desc' };

describe('the saved filters of the Campaigns list', () => {
  it('are guarded by the key the list checks, shared with the manage key, and in the audit words', () => {
    expect(LIST).toMatchObject({
      listKey: 'admin.marketing.campaigns',
      population: 'admin',
      viewKey: MARKETING_CAMPAIGN_VIEW.key,
      shareKey: MARKETING_CAMPAIGN_MANAGE.key,
    });
    expect(ListCampaigns.access.rule).toEqual({ kind: 'permissions', allOf: [LIST.viewKey] });
    expect(LISTS_AUDIT_LIST_KEYS as readonly string[]).toContain(LIST.listKey);
  });

  it('keep a document the list accepts', () => {
    const saved = {
      ...SAVED,
      view: 'running',
      q: 'eid',
      filters: { goal: 'NEW_BUYERS,REPEAT_ORDERS', kind: 'LOCAL', occasion: 'diwali' },
      sort: 'budget',
      direction: 'asc',
    };
    expect(LIST.parsePayload(saved)).toEqual({ ok: true, value: saved });
  });

  it.each([
    [{ ...SAVED, view: 'soon' }],
    [{ ...SAVED, sort: 'money' }],
    [{ ...SAVED, filters: { goal: 'FAME' } }],
    [{ ...SAVED, filters: { status: 'DRAFT' } }],
    [{ ...SAVED, filters: { occasion: 'No Key' } }],
  ])('refuse %j', (payload) => {
    expect(LIST.parsePayload(payload).ok).toBe(false);
  });
});
