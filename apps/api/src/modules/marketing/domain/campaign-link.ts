import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import { campaignStateOf, type CampaignRecord, type FieldIssue } from './campaign';

// Campaign links and partner codes (marketing plan PR 4.3): how an order is tied to the campaign
// that brought it. A link is an address of our own site (`/go/<slug>`) that opens a page and, for a
// visitor who agreed, is remembered for seven days. A partner code is a CART_CODE promotion of the
// campaign that a cook or a local page gives to their followers: promotions alone prices and limits
// it, marketing only knows whose code it is. Pure.

/** How long after its last campaign link an order still counts for it. */
export const LINK_LIFETIME = Temporal.Duration.from({ hours: 7 * 24 });
/** How far the site's clock may be ahead of ours. */
const CLOCK_SKEW = Temporal.Duration.from({ minutes: 5 });

export const MAX_CAMPAIGN_LINKS = 50;
export const MAX_LINK_LABEL_LENGTH = 60;
export const MAX_LINK_PATH_LENGTH = 300;
export const MAX_PARTNER_NAME_LENGTH = 80;
const MIN_SLUG_LENGTH = 3;
const MAX_SLUG_LENGTH = 40;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A path of our own site with an optional query: never a scheme, a host, a backslash or a `#`. */
const PATH =
  /^\/(?:[A-Za-z0-9\-._~/]|%[0-9A-Fa-f]{2})*(?:\?(?:[A-Za-z0-9\-._~=&+/]|%[0-9A-Fa-f]{2})*)?$/;
/** Not pages a campaign opens: another link, the site's own calls, and a buyer's private pages. */
const CLOSED_PATHS = [
  'go',
  'api',
  'account',
  'cart',
  'checkout',
  'invite',
  'blog-preview',
  'language-preview',
  'page-preview',
  'popup-preview',
];

export interface CampaignLinkTerms {
  /** Where the link is used, for the admins: "Instagram bio". */
  readonly label: string;
  /** The page of the site it opens. */
  readonly path: string;
  /** Off: it still opens its page (a printed code never dies) but counts nothing. */
  readonly active: boolean;
}

export interface CampaignLinkRecord extends CampaignLinkTerms {
  readonly id: Id<'CampaignLink'>;
  readonly campaignId: Id<'Campaign'>;
  /** The last part of its address; unique in the Market and never changed. */
  readonly slug: string;
  readonly version: number;
  readonly createdByAccountId: Id<'Account'>;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

export interface CampaignPartnerRecord {
  readonly id: Id<'CampaignPartner'>;
  readonly campaignId: Id<'Campaign'>;
  readonly promotionId: Id<'Promotion'>;
  readonly name: string;
  readonly version: number;
  readonly createdByAccountId: Id<'Account'>;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

export const isLinkSlug = (raw: unknown): raw is string =>
  typeof raw === 'string' &&
  raw.length >= MIN_SLUG_LENGTH &&
  raw.length <= MAX_SLUG_LENGTH &&
  SLUG.test(raw);

function textOf(raw: unknown, path: string, max: number, issues: FieldIssue[]): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text === '') issues.push({ path, code: 'required' });
  else if (/\p{C}/u.test(text)) issues.push({ path, code: 'format' });
  else if (Array.from(text).length > max) issues.push({ path, code: 'length' });
  return text;
}

function isSitePath(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length > MAX_LINK_PATH_LENGTH || !PATH.test(raw)) return false;
  const parts = raw.split('?')[0]!.split('/').slice(1);
  // An empty part would make `//host`, another site; dots would leave the page that was checked.
  // Only the last part may be empty (`/` and `/offers/`).
  if (parts.some((part, index) => part === '' && index < parts.length - 1)) return false;
  let decoded: string[];
  try {
    decoded = parts.map((part) => decodeURIComponent(part).toLowerCase());
  } catch {
    return false;
  }
  if (decoded.some((part) => /^\.{1,2}$/.test(part) || /[/\\\p{C}]/u.test(part))) return false;
  return !CLOSED_PATHS.includes(decoded[0]!);
}

/** The terms of a link from an untrusted body, or every field that is wrong. */
export function parseLinkTerms(raw: {
  readonly label?: unknown;
  readonly path?: unknown;
  readonly active?: unknown;
}): Result<CampaignLinkTerms, readonly FieldIssue[]> {
  const issues: FieldIssue[] = [];
  const label = textOf(raw.label, 'label', MAX_LINK_LABEL_LENGTH, issues);
  if (!isSitePath(raw.path)) issues.push({ path: 'path', code: 'value' });
  if (typeof raw.active !== 'boolean') issues.push({ path: 'active', code: 'type' });
  return issues.length > 0
    ? err(issues)
    : ok({ label, path: raw.path as string, active: raw.active as boolean });
}

export function parsePartnerName(raw: unknown): Result<string, readonly FieldIssue[]> {
  const issues: FieldIssue[] = [];
  const name = textOf(raw, 'name', MAX_PARTNER_NAME_LENGTH, issues);
  return issues.length > 0 ? err(issues) : ok(name);
}

type Dates = Pick<CampaignRecord, 'status' | 'startsAt' | 'endsAt'>;

/** Whether opening the link at `at` counts for its campaign: it is on and the campaign runs. */
export const linkCounts = (
  link: Pick<CampaignLinkRecord, 'active'>,
  campaign: Dates,
  at: Temporal.Instant,
): boolean => link.active && campaignStateOf(campaign, at) === 'RUNNING';

/**
 * Whether an order placed `now` counts for a link opened at `openedAt`: at most seven days ago and
 * while the campaign ran. A link switched off since then still counts what it brought before.
 */
export function orderCountsForLink(
  campaign: Dates,
  openedAt: Temporal.Instant,
  now: Temporal.Instant,
): boolean {
  if (Temporal.Instant.compare(openedAt, now.add(CLOCK_SKEW)) > 0) return false;
  if (Temporal.Instant.compare(openedAt.add(LINK_LIFETIME), now) < 0) return false;
  return campaignStateOf(campaign, openedAt) === 'RUNNING';
}

/** What is known about where one order came from; at least one of the three is there. */
export interface OrderSourceRecord {
  readonly orderId: Id<'Order'>;
  /** The partner whose code the buyer typed. */
  readonly partnerId: Id<'CampaignPartner'> | null;
  readonly link: { readonly id: Id<'CampaignLink'>; readonly openedAt: Temporal.Instant } | null;
  /** Another buyer's invite brought the buyer's account; who that was is not said. */
  readonly friendInvite: boolean;
  readonly recordedAt: Temporal.Instant;
}

export type OrderSource =
  | { readonly kind: 'PARTNER_CODE'; readonly id: Id<'CampaignPartner'> }
  | { readonly kind: 'CAMPAIGN_LINK'; readonly id: Id<'CampaignLink'> };

/** The source of an order, as far as it can be told without knowing whether it was a first order. */
export interface SourceOfOrder {
  /** Null: nothing but, maybe, a friend's invite. */
  readonly source: OrderSource | null;
  /** On the buyer's first order a friend's invite is the source in place of `source`. */
  readonly friendIfFirst: boolean;
}

/**
 * The one source of an order: a partner code the buyer typed wins, then a friend's invite, for a
 * first order only, then the last campaign link of the seven days before. Which order was a buyer's
 * first is known at its payment and to others, so the reader decides that step.
 */
export function sourceOf(record: {
  /** Null also for a code that is nobody's at the time of the order. */
  readonly partnerId: Id<'CampaignPartner'> | null;
  readonly linkId: Id<'CampaignLink'> | null;
  readonly friendInvite: boolean;
}): SourceOfOrder {
  const { partnerId, linkId, friendInvite } = record;
  if (partnerId !== null) {
    return { source: { kind: 'PARTNER_CODE', id: partnerId }, friendIfFirst: false };
  }
  return {
    source: linkId === null ? null : { kind: 'CAMPAIGN_LINK', id: linkId },
    friendIfFirst: friendInvite,
  };
}
