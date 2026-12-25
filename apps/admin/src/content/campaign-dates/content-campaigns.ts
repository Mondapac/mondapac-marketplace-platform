import { callApi } from '../../api/client.ts';

// Which marketing campaigns decide when buyers see a popup, slide or showcase (marketing:
// admin-content-campaigns.controller.ts, marketing plan PR 4.2). Where the Market shows content by
// campaign dates, a piece in planned campaigns is on the site only while one of them runs, whatever
// its own status says.

export const CONTENT_CAMPAIGNS_PATH = 'marketing/admin/content-campaigns';
/** Opens the page of a campaign. */
export const CAMPAIGN_VIEW_PERMISSION = 'marketing.campaign.view';
/** The route's cap: ids per read. */
export const MAX_CONTENT_CAMPAIGN_IDS = 100;

export type DatedContentKind = 'POPUP' | 'SLIDE' | 'SHOWCASE';

export interface HoldingCampaign {
  readonly id: string;
  readonly name: string;
  readonly state: 'SCHEDULED' | 'RUNNING' | 'ENDED';
  readonly startsAt: string;
  readonly endsAt: string;
}
export interface ContentCampaigns {
  /** Of the popup, showcase or slide itself. */
  readonly id: string;
  /** None of its campaigns runs now, so buyers do not see it. */
  readonly hidden: boolean;
  /** At least one, the earliest start first. */
  readonly campaigns: readonly HoldingCampaign[];
}
interface ContentCampaignsAnswer {
  readonly byCampaignDates: boolean;
  readonly items: readonly ContentCampaigns[];
}

/** `null`: no campaign decides. */
export type CampaignsValue = ContentCampaigns | null | 'loading' | 'failed';

export const isHidden = (value: CampaignsValue): value is ContentCampaigns =>
  value !== null && typeof value === 'object' && value.hidden;

/** The campaigns to name: those that run, else the next one, else all that ended, the last first. */
export function namedCampaigns({ campaigns }: ContentCampaigns): readonly HoldingCampaign[] {
  const running = campaigns.filter(({ state }) => state === 'RUNNING');
  if (running.length > 0) return running;
  const next = campaigns.find(({ state }) => state === 'SCHEDULED');
  if (next !== undefined) return [next];
  // Each of them keeps the piece hidden until it is taken out.
  return [...campaigns].sort((a, b) => Date.parse(b.endsAt) - Date.parse(a.endsAt));
}

async function readPart(
  kind: DatedContentKind,
  ids: readonly string[],
): Promise<ReadonlyMap<string, ContentCampaigns> | null> {
  const params = new URLSearchParams({ kind, ids: ids.join(',') });
  try {
    const result = await callApi<ContentCampaignsAnswer>(
      'GET',
      `${CONTENT_CAMPAIGNS_PATH}?${params}`,
    );
    return result.ok ? new Map(result.body.items.map((item) => [item.id, item] as const)) : null;
  } catch {
    return null;
  }
}

/**
 * The campaigns of the pieces a page draws: each piece asks for itself, the asks of one render go
 * together, and everything that shows the piece is told the answer. A new store reads again.
 */
export function createContentCampaignsStore(kind: DatedContentKind) {
  const values = new Map<string, CampaignsValue>();
  const listeners = new Set<() => void>();
  let answers = 0;
  let queued: string[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  async function flush() {
    timer = null;
    const ids = queued;
    queued = [];
    for (let at = 0; at < ids.length; at += MAX_CONTENT_CAMPAIGN_IDS) {
      const part = ids.slice(at, at + MAX_CONTENT_CAMPAIGN_IDS);
      const answer = await readPart(kind, part);
      for (const id of part) values.set(id, answer === null ? 'failed' : (answer.get(id) ?? null));
      answers += 1;
      for (const listener of listeners) listener();
    }
  }

  return {
    get: (id: string): CampaignsValue => (values.has(id) ? (values.get(id) ?? null) : 'loading'),
    /** Changes with every answer. */
    version: () => answers,
    want: (id: string) => {
      if (values.has(id)) return;
      values.set(id, 'loading');
      queued.push(id);
      timer ??= setTimeout(() => void flush(), 0);
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
export type ContentCampaignsStore = ReturnType<typeof createContentCampaignsStore>;
