import { ok } from '@mondapac/shared-kernel';
import {
  AHEAD_NOW,
  aheadContext,
  aheadGate,
  aheadId,
  aheadQuery,
  describeAheadAccess,
  readOnlyUnit,
} from '../../../../test/support/admin-ahead-read';
import { TEST_MARKETS } from '../../../../test/support/test-config';
import { MARKETING_CAMPAIGN_VIEW } from '../contracts/permissions';
import type { MarketingPolicy } from './ports/marketing-policy';
import { ListCampaignsAhead } from './use-cases/list-campaigns-ahead.use-case';

// The campaigns of the dashboard's "Next 7 days" (dashboard plan PR 3), on both Market fixtures.

const configured = { settings: () => ({}) } as unknown as MarketingPolicy;

describeAheadAccess(
  MARKETING_CAMPAIGN_VIEW.key,
  (gate, read) =>
    new ListCampaignsAhead(gate, {
      unitOfWork: readOnlyUnit,
      policy: configured,
      counts: { campaignsAhead: read },
    }),
);

describe.each(TEST_MARKETS)('campaigns ahead in market %s', (code) => {
  const item = {
    kind: 'campaign-starts' as const,
    ends: false,
    at: AHEAD_NOW.add({ hours: 3 }),
    campaignId: aheadId<'Campaign'>(1),
    name: 'Summer',
  };
  const list = (policy: MarketingPolicy) =>
    new ListCampaignsAhead(aheadGate(), {
      unitOfWork: readOnlyUnit,
      policy,
      counts: { campaignsAhead: () => Promise.resolve({ items: [item], total: 1 }) },
    }).execute(aheadContext(code), aheadQuery());

  it('lists them, and none in a Market without marketing', async () => {
    expect(await list(configured)).toEqual(ok({ items: [item], total: 1 }));
    expect(await list({ settings: () => null })).toEqual(ok({ items: [], total: 0 }));
  });
});
