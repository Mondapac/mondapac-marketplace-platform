import type { ContentCampaigns } from '../src/content/campaign-dates/content-campaigns.ts';

// For the screenshot harnesses: `?campaign=SCHEDULED|RUNNING|ENDED` before the hash puts every piece
// asked about in one campaign of that state.

const DATES = {
  SCHEDULED: ['2027-02-07T14:00:00Z', '2027-03-09T14:00:00Z'],
  RUNNING: ['2026-12-19T14:00:00Z', '2027-01-09T14:00:00Z'],
  ENDED: ['2026-11-30T14:00:00Z', '2026-12-20T14:00:00Z'],
} as const;

/** `next`, which never sees a read of campaigns: they are those of the address, none without one. */
export function withCampaigns(next: typeof fetch): typeof fetch {
  const state = new URLSearchParams(window.location.search).get('campaign');
  const answer = (body: object) => Promise.resolve(new Response(JSON.stringify(body)));
  return (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes('marketing/admin/content-campaigns?')) return next(input, init);
    if (state !== 'SCHEDULED' && state !== 'RUNNING' && state !== 'ENDED') {
      return answer({ byCampaignDates: false, items: [] });
    }
    const [startsAt, endsAt] = DATES[state];
    const ids = new URLSearchParams(url.split('?')[1]).get('ids')!.split(',');
    const items = ids.map((id): ContentCampaigns => {
      const name = 'Ramadan 2027, first week';
      const campaigns = [{ id: 'c1', name, state, startsAt, endsAt }] as const;
      return { id, hidden: state !== 'RUNNING', campaigns };
    });
    return answer({ byCampaignDates: true, items });
  };
}
