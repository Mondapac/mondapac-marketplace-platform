import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { ConsumedStepUp } from '../../../platform/authz';
import {
  CampaignCreated,
  CampaignDeleted,
  CampaignEdited,
  CampaignEnded,
  CampaignPromotionsChanged,
  CampaignScheduled,
  CampaignUnscheduled,
  auditStatusOf,
  auditTermsOf,
} from '../domain/audit';
import { NOTHING_SPENT } from '../domain/budget';
import {
  MAX_CAMPAIGN_PROMOTIONS,
  budgetGrows,
  budgetNeedsProof,
  campaignStateOf,
  lockedFieldIssues,
  parseCampaignTerms,
  type CampaignRecord,
  type CampaignStatus,
  type FieldIssue,
} from '../domain/campaign';
import { unknownZones } from '../domain/content';
import { isOffered } from '../domain/occasion-list';
import type { MarketingFailure } from './failures';
import type { MarketingDependencies } from './marketing-dependencies';
import { occasionsOf } from './occasion-list';
import type { OffersUnread } from './ports/campaign-offers';
import type { MarketingSettings } from './ports/marketing-policy';
import {
  atVersion,
  invalid,
  opened,
  spendBudgetProof,
  targetOf,
  type VersionedInput,
} from './shared';

// Every change of a campaign. A change is decided on the version the admin saw and written only
// over that version, so two admins never overwrite each other. Nothing here starts, stops or
// changes a promotion.

const proofFields = (proof: ConsumedStepUp | null) => ({
  stepUpSessionId: proof?.sessionId ?? null,
  stepUpVerifiedAt: proof?.verifiedAt ?? null,
});

/** The zones the Market does not have, but for those the campaign holds. Inside a unit. */
async function zoneIssuesOf(
  deps: MarketingDependencies,
  context: CallContext,
  zones: readonly string[],
  held: readonly string[] = [],
): Promise<readonly FieldIssue[]> {
  if (zones.length === 0) return [];
  return unknownZones(zones, await deps.zones.codesOf(context.market), held);
}

/** Serializable with the removal of an occasion: a campaign never takes one that is being removed. */
const OCCASION_SAFE = { isolation: 'serializable' } as const;

/** The keys a new choice of occasion may name: a hidden or removed one is not offered. In a unit. */
const occasionKeys = async (
  deps: MarketingDependencies,
  context: CallContext,
  settings: MarketingSettings,
): Promise<string[]> =>
  (await occasionsOf(deps, context, settings)).filter(isOffered).map((occasion) => occasion.key);

export async function createCampaign(
  deps: MarketingDependencies,
  context: CallContext,
  input: { readonly terms?: unknown },
): Promise<Result<CampaignRecord, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const { accountId, settings } = open.value;
  const now = deps.clock.now();
  return deps.unitOfWork.run<CampaignRecord, MarketingFailure>(
    context.market,
    async () => {
      const terms = parseCampaignTerms(input.terms, await occasionKeys(deps, context, settings));
      if (!terms.ok) return invalid(terms.error);
      const campaign: CampaignRecord = {
        ...terms.value,
        id: deps.ids.next<'Campaign'>(),
        status: 'DRAFT',
        currency: settings.currency,
        spend: NOTHING_SPENT,
        version: 1,
        createdByAccountId: accountId,
        createdAt: now,
        updatedAt: now,
      };
      const zones = await zoneIssuesOf(deps, context, campaign.zones);
      if (zones.length > 0) return invalid(zones);
      await deps.campaigns.insert(context.market, campaign);
      await deps.audit.record(
        context,
        CampaignCreated.entry(campaign.id, { after: auditTermsOf(campaign) }),
      );
      return ok(campaign);
    },
    OCCASION_SAFE,
  );
}

/** All terms are sent again. An ended campaign is not edited: a new one is made from it. */
export async function editCampaign(
  deps: MarketingDependencies,
  context: CallContext,
  input: VersionedInput & { readonly terms?: unknown },
): Promise<Result<CampaignRecord, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const { settings } = open.value;
  const target = targetOf(input);
  if (!target.ok) return target;
  const now = deps.clock.now();
  return deps.unitOfWork.run<CampaignRecord, MarketingFailure>(
    context.market,
    async () => {
      const found = await atVersion(deps, context, target.value.id, target.value.version);
      if (!found.ok) return found;
      const before = found.value;
      // The occasion it already has stays allowed, also once it is hidden, removed or left the config.
      const keys = await occasionKeys(deps, context, settings);
      if (before.occasion !== null) keys.push(before.occasion.key);
      const terms = parseCampaignTerms(input.terms, keys);
      if (!terms.ok) return invalid(terms.error);
      if (campaignStateOf(before, now) === 'ENDED') return err({ code: 'marketing.invalid-state' });
      const locked = lockedFieldIssues(before, terms.value, now);
      if (locked.length > 0) return invalid(locked);
      const newZones = await zoneIssuesOf(deps, context, terms.value.zones, before.zones);
      if (newZones.length > 0) return invalid(newZones);
      let proof: ConsumedStepUp | null = null;
      if (
        before.status === 'PLANNED' &&
        budgetGrows(before.budgetMinor, terms.value.budgetMinor) &&
        budgetNeedsProof(terms.value.budgetMinor, settings.budgetStepUpMinor)
      ) {
        const spent = await spendBudgetProof(deps, context);
        if (!spent.ok) return spent;
        proof = spent.value;
      }
      const after = { ...before, ...terms.value, version: before.version + 1, updatedAt: now };
      if (!(await deps.campaigns.update(context.market, after))) {
        return err({ code: 'marketing.changed' });
      }
      await deps.audit.record(
        context,
        CampaignEdited.entry(after.id, {
          before: auditTermsOf(before),
          after: { ...auditTermsOf(after), ...proofFields(proof) },
        }),
      );
      return ok(after);
    },
    OCCASION_SAFE,
  );
}

/**
 * Plans a draft (it then runs by its dates) or takes a planned campaign that has not started back
 * to a draft. Planning a budget above the Market's threshold, or no limit, spends a fresh code.
 */
async function moveCampaign(
  deps: MarketingDependencies,
  context: CallContext,
  input: VersionedInput,
  to: CampaignStatus,
): Promise<Result<CampaignRecord, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const target = targetOf(input);
  if (!target.ok) return target;
  const now = deps.clock.now();
  return deps.unitOfWork.run<CampaignRecord, MarketingFailure>(context.market, async () => {
    const found = await atVersion(deps, context, target.value.id, target.value.version);
    if (!found.ok) return found;
    const before = found.value;
    const state = campaignStateOf(before, now);
    if (state !== (to === 'PLANNED' ? 'DRAFT' : 'SCHEDULED')) {
      return err({ code: 'marketing.invalid-state' });
    }
    const after = { ...before, status: to, version: before.version + 1, updatedAt: now };
    if (campaignStateOf(after, now) === 'ENDED') {
      return invalid([{ path: 'endsAt', code: 'in-past' }]);
    }
    if (to === 'PLANNED') {
      const zones = await zoneIssuesOf(deps, context, before.zones);
      if (zones.length > 0) return invalid(zones);
    }
    let proof: ConsumedStepUp | null = null;
    if (
      to === 'PLANNED' &&
      budgetNeedsProof(before.budgetMinor, open.value.settings.budgetStepUpMinor)
    ) {
      const spent = await spendBudgetProof(deps, context);
      if (!spent.ok) return spent;
      proof = spent.value;
    }
    if (!(await deps.campaigns.update(context.market, after))) {
      return err({ code: 'marketing.changed' });
    }
    await deps.audit.record(
      context,
      to === 'PLANNED'
        ? CampaignScheduled.entry(after.id, {
            after: { ...auditTermsOf(after), ...proofFields(proof) },
          })
        : CampaignUnscheduled.entry(after.id, {
            before: auditStatusOf(before),
            after: auditStatusOf(after),
          }),
    );
    return ok(after);
  });
}

export const scheduleCampaign = (
  deps: MarketingDependencies,
  context: CallContext,
  input: VersionedInput,
) => moveCampaign(deps, context, input, 'PLANNED');

export const unscheduleCampaign = (
  deps: MarketingDependencies,
  context: CallContext,
  input: VersionedInput,
) => moveCampaign(deps, context, input, 'DRAFT');

/** Ends a running campaign now, for example when it went wrong. Its promotions go on. */
export async function endCampaign(
  deps: MarketingDependencies,
  context: CallContext,
  input: VersionedInput,
): Promise<Result<CampaignRecord, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const target = targetOf(input);
  if (!target.ok) return target;
  const now = deps.clock.now();
  return deps.unitOfWork.run<CampaignRecord, MarketingFailure>(context.market, async () => {
    const found = await atVersion(deps, context, target.value.id, target.value.version);
    if (!found.ok) return found;
    const before = found.value;
    // At its very first instant it has no length yet, so it cannot end either.
    if (campaignStateOf(before, now) !== 'RUNNING' || before.startsAt.equals(now)) {
      return err({ code: 'marketing.invalid-state' });
    }
    const after = { ...before, endsAt: now, version: before.version + 1, updatedAt: now };
    if (!(await deps.campaigns.update(context.market, after))) {
      return err({ code: 'marketing.changed' });
    }
    await deps.audit.record(
      context,
      CampaignEnded.entry(after.id, {
        before: { endsAt: before.endsAt },
        after: { endsAt: after.endsAt },
      }),
    );
    return ok(after);
  });
}

/** Only a draft is deleted; its promotions stay as they are and are free for another campaign. */
export async function deleteCampaign(
  deps: MarketingDependencies,
  context: CallContext,
  input: VersionedInput,
): Promise<Result<{ readonly id: Id<'Campaign'> }, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const target = targetOf(input);
  if (!target.ok) return target;
  const { id, version } = target.value;
  return deps.unitOfWork.run<{ readonly id: Id<'Campaign'> }, MarketingFailure>(
    context.market,
    async () => {
      const found = await atVersion(deps, context, id, version);
      if (!found.ok) return found;
      if (found.value.status !== 'DRAFT') return err({ code: 'marketing.invalid-state' });
      // A partner's code sells by its promotion's dates, so orders may come before the campaign.
      if (await deps.campaigns.hasOrders(context.market, id)) {
        return err({ code: 'marketing.in-use' });
      }
      if (await deps.campaigns.hasEmails(context.market, id)) {
        return err({ code: 'marketing.in-use' });
      }
      const deleted = await deps.campaigns.deleteDraft(context.market, id, version);
      if (deleted === 'in-use') return err({ code: 'marketing.in-use' });
      if (deleted === 'none') return err({ code: 'marketing.changed' });
      await deps.audit.record(
        context,
        CampaignDeleted.entry(id, { before: auditTermsOf(found.value) }),
      );
      return ok({ id });
    },
  );
}

const UNREAD: Readonly<Record<OffersUnread, MarketingFailure>> = {
  denied: { code: 'access.denied' },
  off: { code: 'marketing.promotions-off' },
  unavailable: { code: 'marketing.promotions-unavailable' },
};

function promotionIdsOf(raw: unknown): Result<readonly Id<'Promotion'>[], MarketingFailure> {
  if (!Array.isArray(raw)) return invalid([{ path: 'promotionIds', code: 'type' }]);
  if (raw.length > MAX_CAMPAIGN_PROMOTIONS) {
    return invalid([{ path: 'promotionIds', code: 'too-many' }]);
  }
  const fields: FieldIssue[] = [];
  const ids = new Set<Id<'Promotion'>>();
  for (const [index, item] of raw.entries()) {
    const id = typeof item === 'string' ? parseId<'Promotion'>(item) : null;
    if (id !== null && id.ok) ids.add(id.value);
    else fields.push({ path: `promotionIds.${index}`, code: 'value' });
  }
  return fields.length > 0 ? invalid(fields) : ok([...ids]);
}

/**
 * Replaces the promotions of a campaign as a set. Only the platform's own promotions are linked,
 * each to one campaign at most. The promotions themselves do not change.
 */
export async function setCampaignPromotions(
  deps: MarketingDependencies,
  context: CallContext,
  input: VersionedInput & { readonly promotionIds?: unknown },
): Promise<Result<CampaignRecord, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const target = targetOf(input);
  if (!target.ok) return target;
  const { id, version } = target.value;
  const wanted = promotionIdsOf(input.promotionIds);
  if (!wanted.ok) return wanted;
  const now = deps.clock.now();

  // Promotions are read before the write unit opens: a unit calls no other module.
  const linked = await deps.unitOfWork.run<readonly Id<'Promotion'>[], MarketingFailure>(
    context.market,
    async () => {
      const found = await atVersion(deps, context, id, version);
      if (!found.ok) return found;
      if (campaignStateOf(found.value, now) === 'ENDED') {
        return err({ code: 'marketing.invalid-state' });
      }
      const links = await deps.campaigns.linksOf(context.market, id);
      return ok(links.map((link) => link.promotionId));
    },
    { readOnly: true },
  );
  if (!linked.ok) return linked;
  const added = wanted.value.filter((one) => !linked.value.includes(one));
  const removed = linked.value.filter((one) => !wanted.value.includes(one));
  if (added.length > 0) {
    const offers = await deps.offers.describe(context, added);
    if (!offers.ok) return err(UNREAD[offers.error]);
    const fields = added.flatMap((one): FieldIssue[] => {
      const offer = offers.value.get(one);
      // The buyer referral reward runs on its own page and budget: a campaign could not stop it. Nor
      // may its budget stop what buyers paid for with their points.
      const own = offer?.type === 'REFERRAL' || offer?.platformKept === true;
      if (offer?.platformOwned === true && !own) return [];
      const code = offer === undefined ? 'not-found' : own ? 'not-allowed' : 'not-platform';
      return [{ path: `promotionIds.${wanted.value.indexOf(one)}`, code }];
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
    const change = { added, removed, at: now, by: open.value.accountId };
    if (!(await deps.campaigns.changePromotions(context.market, id, change))) {
      return err({ code: 'marketing.promotion-taken' });
    }
    await deps.audit.record(
      context,
      CampaignPromotionsChanged.entry(id, {
        before: { promotionIds: linked.value },
        after: { promotionIds: wanted.value },
      }),
    );
    return ok(after);
  });
}
