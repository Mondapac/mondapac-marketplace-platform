import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import type { CampaignTerms, FieldIssue } from './campaign';

// The site content of a campaign (marketing plan PR 4.2): its landing pages, popups, slides and
// showcases. Each keeps its own dates and approval; linking one changes nothing about it. Pure: the
// facts of a piece of content come from storefront.

export const CONTENT_KINDS = ['PAGE', 'POPUP', 'SLIDE', 'SHOWCASE'] as const;
export type ContentKind = (typeof CONTENT_KINDS)[number];

export const MAX_CAMPAIGN_CONTENT = 50;

/** One piece of content; `slideId` names the slide inside the slider `id`, null for the others. */
export interface ContentRef {
  readonly kind: ContentKind;
  readonly id: Id<'CampaignContent'>;
  readonly slideId: Id<'CampaignContent'> | null;
}

export const contentKey = ({ kind, id, slideId }: ContentRef): string =>
  `${kind}:${id}:${slideId ?? ''}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function idOf(raw: unknown): Id<'CampaignContent'> | null {
  const id = typeof raw === 'string' ? parseId<'CampaignContent'>(raw) : null;
  return id !== null && id.ok ? id.value : null;
}

function refOf(raw: unknown): ContentRef | null {
  if (!isRecord(raw)) return null;
  const kind = CONTENT_KINDS.find((one) => one === raw.kind);
  const id = idOf(raw.id);
  if (kind === undefined || id === null) return null;
  if (kind !== 'SLIDE') return (raw.slideId ?? null) === null ? { kind, id, slideId: null } : null;
  const slideId = idOf(raw.slideId);
  return slideId === null ? null : { kind, id, slideId };
}

/** The content of a campaign from an untrusted body, each piece once, or every wrong entry. */
export function parseCampaignContent(
  raw: unknown,
): Result<readonly ContentRef[], readonly FieldIssue[]> {
  if (!Array.isArray(raw)) return err([{ path: 'content', code: 'type' }]);
  if (raw.length > MAX_CAMPAIGN_CONTENT) return err([{ path: 'content', code: 'too-many' }]);
  const issues: FieldIssue[] = [];
  const refs = new Map<string, ContentRef>();
  const slides = new Map<string, string>();
  for (const [index, item] of raw.entries()) {
    const ref = refOf(item);
    if (ref === null) {
      issues.push({ path: `content.${index}`, code: 'value' });
      continue;
    }
    const key = contentKey(ref);
    // A slide is stored by its own id: one id in two sliders (never made by the panel) is refused.
    if (ref.slideId !== null && (slides.get(ref.slideId) ?? key) !== key) {
      issues.push({ path: `content.${index}`, code: 'duplicate' });
      continue;
    }
    if (ref.slideId !== null) slides.set(ref.slideId, key);
    refs.set(key, ref);
  }
  return issues.length > 0 ? err(issues) : ok([...refs.values()]);
}

export const CONTENT_ISSUES = [
  /** It no longer exists. */
  'missing',
  'not-published',
  'waiting-approval',
  'paused',
  'ended',
  'archived',
  /** Its own dates do not cover the whole campaign. */
  'outside-dates',
  /** A showcase or slider that no published page shows. */
  'not-on-page',
  /** A popup of a LOCAL campaign that also shows outside the campaign's delivery zones. */
  'outside-zones',
] as const;
export type ContentIssue = (typeof CONTENT_ISSUES)[number];

export interface ContentFacts {
  readonly status: 'draft' | 'pending' | 'scheduled' | 'live' | 'ended' | 'paused' | 'archived';
  readonly startsAt: Temporal.Instant | null;
  readonly endsAt: Temporal.Instant | null;
  readonly placed: boolean;
  /** The delivery zones it is limited to, empty for all; null: it cannot be limited. */
  readonly areas: readonly string[] | null;
}

const STATUS_ISSUE: Readonly<Partial<Record<ContentFacts['status'], ContentIssue>>> = {
  draft: 'not-published',
  pending: 'waiting-approval',
  paused: 'paused',
  ended: 'ended',
  archived: 'archived',
};

/** Why a piece of content is not ready for the campaign; empty means it is. */
export function contentIssues(
  campaign: Pick<CampaignTerms, 'startsAt' | 'endsAt' | 'kind' | 'zones'>,
  content: ContentFacts | null,
): readonly ContentIssue[] {
  if (content === null) return ['missing'];
  const { status, startsAt, endsAt, areas } = content;
  if (status === 'archived') return ['archived'];
  const issues: ContentIssue[] = [];
  const ofStatus = STATUS_ISSUE[status];
  if (ofStatus !== undefined) issues.push(ofStatus);
  const startsLate = startsAt !== null && Temporal.Instant.compare(startsAt, campaign.startsAt) > 0;
  const endsEarly = endsAt !== null && Temporal.Instant.compare(endsAt, campaign.endsAt) < 0;
  // An ended one is said once.
  if (status !== 'ended' && (startsLate || endsEarly)) issues.push('outside-dates');
  if (!content.placed) issues.push('not-on-page');
  if (
    campaign.kind === 'LOCAL' &&
    areas !== null &&
    (areas.length === 0 || areas.some((area) => !campaign.zones.includes(area)))
  ) {
    issues.push('outside-zones');
  }
  return issues;
}

/** The zones among `zones` the Market does not have, each on its own field. */
export const unknownZones = (
  zones: readonly string[],
  known: ReadonlySet<string>,
  /** Zones the campaign holds already: an area archived since does not block another edit. */
  held: readonly string[] = [],
): readonly FieldIssue[] =>
  zones.flatMap((zone, index) =>
    known.has(zone) || held.includes(zone) ? [] : [{ path: `zones.${index}`, code: 'not-found' }],
  );
