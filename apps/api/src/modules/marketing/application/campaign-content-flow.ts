import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { CampaignContentChanged, auditContentOf } from '../domain/audit';
import { campaignStateOf, type CampaignRecord, type FieldIssue } from '../domain/campaign';
import {
  CONTENT_KINDS,
  contentIssues,
  contentKey,
  parseCampaignContent,
  type ContentIssue,
  type ContentRef,
} from '../domain/content';
import type { MarketingFailure } from './failures';
import type { MarketingDependencies } from './marketing-dependencies';
import type { CampaignContentView, ContentUnread } from './ports/campaign-content';
import type { PlannedTime } from './ports/campaign.repository';
import { atVersion, invalid, opened, targetOf, type VersionedInput } from './shared';

// The site content of a campaign: landing pages, popups, slides and showcases, linked as a set.
// Nothing here publishes, approves, dates or stops content; the same piece may be in more than one
// campaign, as a page or popup is used again the next year.

export interface CampaignContentItem extends ContentRef {
  /** Why it is not shown, or `read`. */
  readonly state: 'read' | ContentUnread;
  /** Null: not read, or it does not exist any more. */
  readonly content: CampaignContentView | null;
  /** Empty when ready, and when it is not read. */
  readonly issues: readonly ContentIssue[];
  /** Buyers do not see it now: planned campaigns decide when it shows, and none of them runs. */
  readonly hidden: boolean;
}

export interface CampaignContentPart {
  readonly items: readonly CampaignContentItem[];
  /** How many of those the caller may read are not ready. */
  readonly notReady: number;
  /** The Market shows popups, slides and showcases by the dates of their campaigns. */
  readonly byCampaignDates: boolean;
}

const runsAt = ({ start, end }: PlannedTime, now: Temporal.Instant): boolean =>
  Temporal.Instant.compare(start, now) <= 0 && Temporal.Instant.compare(now, end) < 0;

type Read = ReadonlyMap<string, CampaignContentView> | ContentUnread;

/** The content by its kind, or per kind why it cannot be read. Outside every unit. */
async function readContent(
  deps: MarketingDependencies,
  context: CallContext,
  refs: readonly ContentRef[],
): Promise<ReadonlyMap<string, Read>> {
  const answers = new Map<string, Read>();
  for (const kind of CONTENT_KINDS) {
    const ofKind = refs.filter((ref) => ref.kind === kind);
    if (ofKind.length === 0) continue;
    const read = await deps.content.describe(context, kind, ofKind);
    answers.set(kind, read.ok ? read.value : read.error);
  }
  return answers;
}

/** What the campaign's page shows of its content. */
export async function contentPartOf(
  deps: MarketingDependencies,
  context: CallContext,
  campaign: CampaignRecord,
  refs: readonly ContentRef[],
  /** The times of the planned campaigns that hold each piece (`contentTimes`). */
  times: ReadonlyMap<string, readonly PlannedTime[]>,
): Promise<CampaignContentPart> {
  const answers = await readContent(deps, context, refs);
  const now = deps.clock.now();
  const items = refs.map((ref): CampaignContentItem => {
    const held = ref.kind === 'PAGE' ? undefined : times.get(contentKey(ref));
    const hidden = held !== undefined && !held.some((time) => runsAt(time, now));
    const answer = answers.get(ref.kind);
    if (answer === undefined || typeof answer === 'string') {
      return { ...ref, state: answer ?? 'unavailable', content: null, issues: [], hidden };
    }
    const content = answer.get(contentKey(ref)) ?? null;
    return { ...ref, state: 'read', content, issues: contentIssues(campaign, content), hidden };
  });
  return {
    items,
    notReady: items.filter((item) => item.issues.length > 0).length,
    byCampaignDates: deps.policy.settings(context.market)?.campaignDisplay === true,
  };
}

/**
 * Replaces the site content of a campaign as a set. The content itself does not change. An ended
 * campaign takes no new content, but gives its own back: a popup it holds is hidden while the
 * Market shows content by campaign dates.
 */
export async function setCampaignContent(
  deps: MarketingDependencies,
  context: CallContext,
  input: VersionedInput & { readonly content?: unknown },
): Promise<Result<CampaignRecord, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const target = targetOf(input);
  if (!target.ok) return target;
  const { id, version } = target.value;
  const parsed = parseCampaignContent(input.content);
  if (!parsed.ok) return invalid(parsed.error);
  const wanted = parsed.value;
  const now = deps.clock.now();

  // Storefront is read before the write unit opens: a unit calls no other module.
  const linked = await deps.unitOfWork.run<
    { readonly refs: readonly ContentRef[]; readonly ended: boolean },
    MarketingFailure
  >(
    context.market,
    async () => {
      const found = await atVersion(deps, context, id, version);
      if (!found.ok) return found;
      return ok({
        refs: await deps.campaigns.contentOf(context.market, id),
        ended: campaignStateOf(found.value, now) === 'ENDED',
      });
    },
    { readOnly: true },
  );
  if (!linked.ok) return linked;
  const wantedKeys = new Set(wanted.map(contentKey));
  const linkedKeys = new Set(linked.value.refs.map(contentKey));
  const added = wanted.filter((ref) => !linkedKeys.has(contentKey(ref)));
  const removed = linked.value.refs.filter((ref) => !wantedKeys.has(contentKey(ref)));
  if (linked.value.ended && added.length > 0) return err({ code: 'marketing.invalid-state' });
  if (added.length > 0) {
    const answers = await readContent(deps, context, added);
    for (const answer of answers.values()) {
      if (answer === 'denied') return err({ code: 'access.denied' });
      if (answer === 'unavailable') return err({ code: 'marketing.content-unavailable' });
    }
    const fields = added.flatMap((ref): FieldIssue[] => {
      const answer = answers.get(ref.kind);
      const found = typeof answer === 'object' ? answer.get(contentKey(ref)) : undefined;
      if (found !== undefined && found.status !== 'archived') return [];
      const code = found === undefined ? 'not-found' : 'archived';
      return [{ path: `content.${wanted.indexOf(ref)}`, code }];
    });
    if (fields.length > 0) return invalid(fields);
  }

  return deps.unitOfWork.run<CampaignRecord, MarketingFailure>(context.market, async () => {
    const found = await atVersion(deps, context, id, version);
    if (!found.ok) return found;
    if (added.length === 0 && removed.length === 0) return found;
    const after = { ...found.value, version: version + 1, updatedAt: now };
    // The version first: what was read above is still what is linked once this row is ours.
    if (!(await deps.campaigns.update(context.market, after))) {
      return err({ code: 'marketing.changed' });
    }
    await deps.campaigns.changeContent(context.market, id, {
      added,
      removed,
      at: now,
      by: open.value.accountId,
    });
    await deps.audit.record(
      context,
      CampaignContentChanged.entry(id, {
        before: auditContentOf(linked.value.refs),
        after: auditContentOf(wanted),
      }),
    );
    return ok(after);
  });
}
