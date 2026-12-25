import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  CampaignLinkChanged,
  CampaignLinkCreated,
  CampaignLinkRemoved,
  CampaignPartnerAdded,
  CampaignPartnerRemoved,
  CampaignPartnerRenamed,
} from '../domain/audit';
import { campaignStateOf, type CampaignRecord } from '../domain/campaign';
import {
  MAX_CAMPAIGN_LINKS,
  isLinkSlug,
  parseLinkTerms,
  parsePartnerName,
  type CampaignLinkRecord,
  type CampaignPartnerRecord,
} from '../domain/campaign-link';
import type { MarketingFailure } from './failures';
import type { MarketingDependencies } from './marketing-dependencies';
import type { CampaignOfferView, OffersUnread } from './ports/campaign-offers';
import type {
  CampaignLinkRepository,
  CountedLink,
  Removal,
} from './ports/campaign-link.repository';
import { campaignIdOf, invalid, opened, versionOf } from './shared';

// The links and partner codes of a campaign, as an admin manages them. Nothing here makes, prices
// or limits a code: a partner code is a CART_CODE promotion that already belongs to the campaign.

export interface CampaignLinkDependencies extends MarketingDependencies {
  readonly links: CampaignLinkRepository;
}

export interface CampaignPartnerView {
  readonly partner: CampaignPartnerRecord;
  /** Whether its promotion is still one of the campaign's. */
  readonly inCampaign: boolean;
  /** Null: the promotion cannot be found, or promotions cannot be shown (`offersState`). */
  readonly offer: CampaignOfferView | null;
}

export interface CampaignLinksView {
  /** Whether the Market counts links at all (Market config `marketing.campaignLinks`). */
  readonly counting: boolean;
  readonly links: readonly CountedLink[];
  readonly partners: readonly CampaignPartnerView[];
  readonly offersState: 'read' | OffersUnread;
}

/** The links and partner codes of one campaign. */
export async function viewCampaignLinks(
  deps: CampaignLinkDependencies,
  context: CallContext,
  input: { readonly campaignId?: unknown },
): Promise<Result<CampaignLinksView, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const id = campaignIdOf(input.campaignId);
  if (!id.ok) return id;
  const { market } = context;
  const read = await deps.unitOfWork.run<
    {
      readonly links: readonly CountedLink[];
      readonly partners: readonly CampaignPartnerRecord[];
      readonly linked: ReadonlySet<Id<'Promotion'>>;
    },
    MarketingFailure
  >(
    market,
    async () => {
      if ((await deps.campaigns.find(market, id.value)) === null) {
        return err({ code: 'marketing.not-found' });
      }
      const links = await deps.links.linksOf(market, id.value);
      const partners = await deps.links.partnersOf(market, id.value);
      const promotions = await deps.campaigns.linksOf(market, id.value);
      return ok({ links, partners, linked: new Set(promotions.map((one) => one.promotionId)) });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { links, partners, linked } = read.value;
  const offers = await deps.offers.describe(
    context,
    partners.map((partner) => partner.promotionId),
  );
  return ok({
    counting: open.value.settings.campaignLinks,
    links,
    partners: partners.map((partner) => ({
      partner,
      inCampaign: linked.has(partner.promotionId),
      offer: offers.ok ? (offers.value.get(partner.promotionId) ?? null) : null,
    })),
    offersState: offers.ok ? 'read' : offers.error,
  });
}

/** The campaign something is added to: it exists and has not ended. Inside a unit. */
async function openCampaign(
  deps: CampaignLinkDependencies,
  context: CallContext,
  id: Id<'Campaign'>,
): Promise<Result<CampaignRecord, MarketingFailure>> {
  const found = await deps.campaigns.find(context.market, id);
  if (found === null) return err({ code: 'marketing.not-found' });
  return campaignStateOf(found, deps.clock.now()) === 'ENDED'
    ? err({ code: 'marketing.invalid-state' })
    : ok(found);
}

/** The id of a link or a partner in a route; one that is no id does not exist. */
function rowIdOf<T extends string>(raw: unknown): Result<Id<T>, MarketingFailure> {
  const id = typeof raw === 'string' ? parseId<T>(raw) : null;
  return id !== null && id.ok ? ok(id.value) : err({ code: 'marketing.not-found' });
}

export interface NewLinkInput {
  readonly campaignId?: unknown;
  readonly slug?: unknown;
  readonly label?: unknown;
  readonly path?: unknown;
}

/** Adds a link. Its address is fixed from here on: it is going to be printed and posted. */
export async function createCampaignLink(
  deps: CampaignLinkDependencies,
  context: CallContext,
  input: NewLinkInput,
): Promise<Result<CampaignLinkRecord, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const campaignId = campaignIdOf(input.campaignId);
  if (!campaignId.ok) return campaignId;
  const terms = parseLinkTerms({ label: input.label, path: input.path, active: true });
  const slug = isLinkSlug(input.slug) ? input.slug : null;
  if (!terms.ok || slug === null) {
    return invalid([
      ...(slug === null ? [{ path: 'slug', code: 'format' }] : []),
      ...(terms.ok ? [] : terms.error),
    ]);
  }
  const now = deps.clock.now();
  const link: CampaignLinkRecord = {
    ...terms.value,
    id: deps.ids.next<'CampaignLink'>(),
    campaignId: campaignId.value,
    slug,
    version: 1,
    createdByAccountId: open.value.accountId,
    createdAt: now,
    updatedAt: now,
  };
  return deps.unitOfWork.run<CampaignLinkRecord, MarketingFailure>(context.market, async () => {
    const campaign = await openCampaign(deps, context, campaignId.value);
    if (!campaign.ok) return campaign;
    const there = await deps.links.linksOf(context.market, campaignId.value);
    if (there.length >= MAX_CAMPAIGN_LINKS) return invalid([{ path: 'slug', code: 'too-many' }]);
    if (!(await deps.links.insertLink(context.market, link))) {
      return err({ code: 'marketing.link-taken' });
    }
    await deps.audit.record(
      context,
      CampaignLinkCreated.entry(link.id, {
        after: { campaignId: link.campaignId, active: link.active },
      }),
    );
    return ok(link);
  });
}

export interface LinkTargetInput {
  readonly linkId?: unknown;
  readonly expectedVersion?: unknown;
}

/** Changes what a link is called, where it goes and whether it counts; also of an ended campaign. */
export async function editCampaignLink(
  deps: CampaignLinkDependencies,
  context: CallContext,
  input: LinkTargetInput & {
    readonly label?: unknown;
    readonly path?: unknown;
    readonly active?: unknown;
  },
): Promise<Result<CampaignLinkRecord, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const id = rowIdOf<'CampaignLink'>(input.linkId);
  if (!id.ok) return id;
  const version = versionOf(input.expectedVersion);
  if (!version.ok) return version;
  const terms = parseLinkTerms(input);
  if (!terms.ok) return invalid(terms.error);
  return deps.unitOfWork.run<CampaignLinkRecord, MarketingFailure>(context.market, async () => {
    const before = await deps.links.findLink(context.market, id.value);
    if (before === null) return err({ code: 'marketing.not-found' });
    if (before.version !== version.value) return err({ code: 'marketing.changed' });
    const after = {
      ...before,
      ...terms.value,
      version: before.version + 1,
      updatedAt: deps.clock.now(),
    };
    if (!(await deps.links.updateLink(context.market, after))) {
      return err({ code: 'marketing.changed' });
    }
    await deps.audit.record(
      context,
      CampaignLinkChanged.entry(after.id, {
        before: { active: before.active },
        after: { active: after.active, pageChanged: after.path !== before.path },
      }),
    );
    return ok(after);
  });
}

const NOT_REMOVED: Readonly<Record<Exclude<Removal, 'removed'>, MarketingFailure>> = {
  changed: { code: 'marketing.changed' },
  'in-use': { code: 'marketing.in-use' },
};

/** Removes a link nobody used yet; one that was opened is switched off instead. */
export async function removeCampaignLink(
  deps: CampaignLinkDependencies,
  context: CallContext,
  input: LinkTargetInput,
): Promise<Result<{ readonly id: Id<'CampaignLink'> }, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const id = rowIdOf<'CampaignLink'>(input.linkId);
  if (!id.ok) return id;
  const version = versionOf(input.expectedVersion);
  if (!version.ok) return version;
  return deps.unitOfWork.run<{ readonly id: Id<'CampaignLink'> }, MarketingFailure>(
    context.market,
    async () => {
      const found = await deps.links.findLink(context.market, id.value);
      if (found === null) return err({ code: 'marketing.not-found' });
      const removal = await deps.links.removeLink(context.market, id.value, version.value);
      if (removal !== 'removed') return err(NOT_REMOVED[removal]);
      await deps.audit.record(
        context,
        CampaignLinkRemoved.entry(found.id, {
          before: { campaignId: found.campaignId, active: found.active },
        }),
      );
      return ok({ id: found.id });
    },
  );
}

const UNREAD: Readonly<Record<OffersUnread, MarketingFailure>> = {
  denied: { code: 'access.denied' },
  off: { code: 'marketing.promotions-off' },
  unavailable: { code: 'marketing.promotions-unavailable' },
};

/**
 * Says whose code a promotion of the campaign is. Only a CART_CODE promotion that already belongs
 * to the campaign: promotions made it, with its limit in all and per customer.
 */
export async function addCampaignPartner(
  deps: CampaignLinkDependencies,
  context: CallContext,
  input: {
    readonly campaignId?: unknown;
    readonly promotionId?: unknown;
    readonly name?: unknown;
  },
): Promise<Result<CampaignPartnerRecord, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const campaignId = campaignIdOf(input.campaignId);
  if (!campaignId.ok) return campaignId;
  const promotion =
    typeof input.promotionId === 'string' ? parseId<'Promotion'>(input.promotionId) : null;
  const name = parsePartnerName(input.name);
  if (promotion === null || !promotion.ok || !name.ok) {
    return invalid([
      ...(promotion !== null && promotion.ok ? [] : [{ path: 'promotionId', code: 'value' }]),
      ...(name.ok ? [] : name.error),
    ]);
  }
  const promotionId = promotion.value;
  // Promotions are read before the write unit opens: a unit calls no other module.
  const offers = await deps.offers.describe(context, [promotionId]);
  if (!offers.ok) return err(UNREAD[offers.error]);
  const offer = offers.value.get(promotionId);
  if (offer === undefined) return invalid([{ path: 'promotionId', code: 'not-found' }]);
  if (offer.type !== 'CART_CODE' || offer.code === null) {
    return invalid([{ path: 'promotionId', code: 'not-a-code' }]);
  }
  const now = deps.clock.now();
  const partner: CampaignPartnerRecord = {
    id: deps.ids.next<'CampaignPartner'>(),
    campaignId: campaignId.value,
    promotionId,
    name: name.value,
    version: 1,
    createdByAccountId: open.value.accountId,
    createdAt: now,
    updatedAt: now,
  };
  return deps.unitOfWork.run<CampaignPartnerRecord, MarketingFailure>(context.market, async () => {
    const campaign = await openCampaign(deps, context, campaignId.value);
    if (!campaign.ok) return campaign;
    const linked = await deps.campaigns.linksOf(context.market, campaignId.value);
    if (!linked.some((one) => one.promotionId === promotionId)) {
      return invalid([{ path: 'promotionId', code: 'not-in-campaign' }]);
    }
    if (!(await deps.links.insertPartner(context.market, partner))) {
      return err({ code: 'marketing.partner-taken' });
    }
    await deps.audit.record(
      context,
      CampaignPartnerAdded.entry(partner.id, {
        after: { campaignId: partner.campaignId, promotionId },
      }),
    );
    return ok(partner);
  });
}

export interface PartnerTargetInput {
  readonly partnerId?: unknown;
  readonly expectedVersion?: unknown;
}

export async function renameCampaignPartner(
  deps: CampaignLinkDependencies,
  context: CallContext,
  input: PartnerTargetInput & { readonly name?: unknown },
): Promise<Result<CampaignPartnerRecord, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const id = rowIdOf<'CampaignPartner'>(input.partnerId);
  if (!id.ok) return id;
  const version = versionOf(input.expectedVersion);
  if (!version.ok) return version;
  const name = parsePartnerName(input.name);
  if (!name.ok) return invalid(name.error);
  return deps.unitOfWork.run<CampaignPartnerRecord, MarketingFailure>(context.market, async () => {
    const before = await deps.links.findPartner(context.market, id.value);
    if (before === null) return err({ code: 'marketing.not-found' });
    if (before.version !== version.value) return err({ code: 'marketing.changed' });
    const after = {
      ...before,
      name: name.value,
      version: before.version + 1,
      updatedAt: deps.clock.now(),
    };
    if (!(await deps.links.updatePartner(context.market, after))) {
      return err({ code: 'marketing.changed' });
    }
    await deps.audit.record(context, CampaignPartnerRenamed.entry(after.id, {}));
    return ok(after);
  });
}

/** Takes a partner off a code no order came from; the promotion itself stays as it is. */
export async function removeCampaignPartner(
  deps: CampaignLinkDependencies,
  context: CallContext,
  input: PartnerTargetInput,
): Promise<Result<{ readonly id: Id<'CampaignPartner'> }, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const id = rowIdOf<'CampaignPartner'>(input.partnerId);
  if (!id.ok) return id;
  const version = versionOf(input.expectedVersion);
  if (!version.ok) return version;
  return deps.unitOfWork.run<{ readonly id: Id<'CampaignPartner'> }, MarketingFailure>(
    context.market,
    async () => {
      const found = await deps.links.findPartner(context.market, id.value);
      if (found === null) return err({ code: 'marketing.not-found' });
      const removal = await deps.links.removePartner(context.market, id.value, version.value);
      if (removal !== 'removed') return err(NOT_REMOVED[removal]);
      await deps.audit.record(
        context,
        CampaignPartnerRemoved.entry(found.id, {
          before: { campaignId: found.campaignId, promotionId: found.promotionId },
        }),
      );
      return ok({ id: found.id });
    },
  );
}
