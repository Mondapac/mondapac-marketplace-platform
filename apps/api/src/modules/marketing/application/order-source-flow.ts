import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { isLinkSlug, linkCounts, orderCountsForLink } from '../domain/campaign-link';
import type { CampaignLinkRepository } from './ports/campaign-link.repository';
import type { MarketingPolicy } from './ports/marketing-policy';
import type { SourceRepository } from './ports/source.repository';

// What the buyer site and checkout tell marketing: a link was opened, and an order was placed.
// Of the person only one thing is read: whether a friend's invite brought their account, kept as yes
// or no. Nothing about them is logged; whether a visitor agreed to be remembered is the site's to
// check, because only the site can keep a cookie.

export interface OrderSourceDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly links: CampaignLinkRepository;
  readonly sources: Pick<SourceRepository, 'findAccount'>;
  readonly policy: MarketingPolicy;
  readonly clock: Clock;
}

export interface OpenedLink {
  readonly path: string;
  /** Whether the opening counts for the campaign, so the site may remember it for its order. */
  readonly counts: boolean;
}

export type OpenLinkFailure = { readonly code: 'marketing.not-found' };

export interface OpenLinkInput {
  readonly slug?: unknown;
  /** False for an opening that is not a person's (a preview, a prefetch): the page only. */
  readonly count?: unknown;
  /** `Sec-GPC: 1`: nothing is counted or remembered. */
  readonly globalPrivacyControl: boolean;
}

/**
 * Where a link goes, and one more opening of it. It always answers the page, also when the link is
 * off, its campaign is over or the Market counts no links: a printed code never dies.
 */
export async function openCampaignLink(
  deps: OrderSourceDependencies,
  context: CallContext,
  input: OpenLinkInput,
): Promise<Result<OpenedLink, OpenLinkFailure>> {
  const { slug } = input;
  const settings = deps.policy.settings(context.market);
  if (settings === null || !isLinkSlug(slug)) return err({ code: 'marketing.not-found' });
  const now = deps.clock.now();
  const wanted =
    settings.campaignLinks && input.count === true && input.globalPrivacyControl === false;
  return deps.unitOfWork.run<OpenedLink, OpenLinkFailure>(
    context.market,
    async () => {
      const found = await deps.links.findBySlug(context.market, slug);
      if (found === null) return err({ code: 'marketing.not-found' });
      const counts = wanted && linkCounts(found.link, found.campaign, now);
      if (counts) {
        const day = now.toZonedDateTimeISO(settings.timeZone).toPlainDate();
        await deps.links.addOpen(context.market, found.link.id, day);
      }
      return ok({ path: found.link.path, counts });
    },
    { readOnly: !wanted },
  );
}

/** What checkout hands over of the link the site remembered: `<slug>.<unix seconds>`. */
export interface RememberedLink {
  readonly slug: string;
  readonly openedAt: Temporal.Instant;
}

/** Reads {@link RememberedLink} from its text; anything else is no link. */
export function rememberedLinkOf(raw: unknown): RememberedLink | null {
  const match = typeof raw === 'string' ? /^([a-z0-9-]{3,40})\.(\d{10})$/.exec(raw) : null;
  if (match === null || !isLinkSlug(match[1])) return null;
  return {
    slug: match[1],
    openedAt: Temporal.Instant.fromEpochMilliseconds(Number(match[2]) * 1000),
  };
}

export interface RecordOrderSourceInput {
  readonly orderId: Id<'Order'>;
  /** The customer who placed it: read, never stored with the order. */
  readonly accountId: Id<'Account'>;
  /** The promotions the order holds. */
  readonly promotionIds: readonly Id<'Promotion'>[];
  /** The link the site remembered for this browser, unchecked; null without one. */
  readonly campaignLink: string | null;
}

/**
 * Keeps where a placed order came from, once. A partner is known by the promotion of the code the
 * buyer typed; a link counts for seven days and only in a Market that counts links; a friend's invite
 * is the stored source of the account (an older one not copied yet is missed). It is kept for every
 * order of that buyer, because whether this one is their first is known only at its payment. An order
 * from none of them leaves no row.
 */
export async function recordOrderSource(
  deps: OrderSourceDependencies,
  context: CallContext,
  input: RecordOrderSourceInput,
): Promise<Result<{ readonly recorded: boolean }, AccessDenied>> {
  const settings = deps.policy.settings(context.market);
  if (settings === null) return ok({ recorded: false });
  const remembered = settings.campaignLinks ? rememberedLinkOf(input.campaignLink) : null;
  const { market } = context;
  const now = deps.clock.now();
  return deps.unitOfWork.run<{ readonly recorded: boolean }, AccessDenied>(market, async () => {
    const partner = await deps.links.partnerOfAny(market, input.promotionIds);
    const found = remembered === null ? null : await deps.links.findBySlug(market, remembered.slug);
    const link =
      remembered !== null &&
      found !== null &&
      orderCountsForLink(found.campaign, remembered.openedAt, now)
        ? { id: found.link.id, openedAt: remembered.openedAt }
        : null;
    const brought = await deps.sources.findAccount(market, input.accountId);
    const friendInvite = brought?.source.kind === 'FRIEND';
    if (partner === null && link === null && !friendInvite) return ok({ recorded: false });
    await deps.links.recordSource(market, {
      orderId: input.orderId,
      partnerId: partner?.id ?? null,
      link,
      friendInvite,
      recordedAt: now,
    });
    return ok({ recorded: true });
  });
}
