import { auditField, defineAuditAction, money } from '@mondapac/shared-kernel';
import type { Money } from '@mondapac/shared-kernel';
import {
  CAMPAIGN_GOALS,
  CAMPAIGN_KINDS,
  CAMPAIGN_STATUSES,
  MAX_CAMPAIGN_PROMOTIONS,
  type CampaignRecord,
} from './campaign';
import { MAX_CAMPAIGN_CONTENT, type ContentRef } from './content';

// The audited actions of marketing, registered at boot with
// `registerAuditActions('marketing', MARKETING_AUDIT_ACTIONS)`. Ids, codes, instants and money
// only: a campaign's name is free text and has no field here.

export const CAMPAIGN_TARGET = 'marketing.campaign';
export const CAMPAIGN_LINK_TARGET = 'marketing.campaign-link';
export const CAMPAIGN_PARTNER_TARGET = 'marketing.campaign-partner';
export const OCCASION_DATES_TARGET = 'marketing.occasion-dates';

/** `NEW_BUYERS` as an audit enum code: `new-buyers` (audit enums are lower-case). */
type AuditCode<S extends string> = S extends `${infer A}_${infer B}`
  ? `${Lowercase<A>}-${AuditCode<B>}`
  : Lowercase<S>;
const auditCode = <S extends string>(value: S): AuditCode<S> =>
  value.toLowerCase().replaceAll('_', '-') as AuditCode<S>;
const codesOf = <const L extends readonly string[]>(
  values: L,
): { [K in keyof L]: AuditCode<L[K] & string> } => values.map(auditCode) as never;

const status = auditField.enumOf(codesOf(CAMPAIGN_STATUSES));
const terms = {
  status,
  goal: auditField.enumOf(codesOf(CAMPAIGN_GOALS)),
  kind: auditField.enumOf(codesOf(CAMPAIGN_KINDS)),
  occasionYear: auditField.optional(auditField.integer()),
  startsAt: auditField.instant(),
  endsAt: auditField.instant(),
  /** Null is "no total limit". */
  budget: auditField.optional(auditField.money()),
  zoneCount: auditField.integer(),
};
const stepUp = {
  stepUpSessionId: auditField.optional(auditField.id()),
  stepUpVerifiedAt: auditField.optional(auditField.instant()),
};

export const CampaignCreated = defineAuditAction({
  action: 'marketing.campaign.created',
  targetType: CAMPAIGN_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: terms,
});

export const CampaignEdited = defineAuditAction({
  action: 'marketing.campaign.edited',
  targetType: CAMPAIGN_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: terms,
  after: { ...terms, ...stepUp },
});

/** A draft was planned: it runs by its dates from now on. */
export const CampaignScheduled = defineAuditAction({
  action: 'marketing.campaign.scheduled',
  targetType: CAMPAIGN_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: { ...terms, ...stepUp },
});

/** A planned campaign that had not started went back to a draft. */
export const CampaignUnscheduled = defineAuditAction({
  action: 'marketing.campaign.unscheduled',
  targetType: CAMPAIGN_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: { status },
  after: { status },
});

/** An admin ended a running campaign now. Its promotions go on by their own terms. */
export const CampaignEnded = defineAuditAction({
  action: 'marketing.campaign.ended',
  targetType: CAMPAIGN_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: { endsAt: auditField.instant() },
  after: { endsAt: auditField.instant() },
});

export const CampaignDeleted = defineAuditAction({
  action: 'marketing.campaign.deleted',
  targetType: CAMPAIGN_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: terms,
});

export const CampaignLinkCreated = defineAuditAction({
  action: 'marketing.campaign-link.created',
  targetType: CAMPAIGN_LINK_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: { campaignId: auditField.id(), active: auditField.boolean() },
});

export const CampaignLinkChanged = defineAuditAction({
  action: 'marketing.campaign-link.changed',
  targetType: CAMPAIGN_LINK_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: { active: auditField.boolean() },
  after: { active: auditField.boolean(), pageChanged: auditField.boolean() },
});

export const CampaignLinkRemoved = defineAuditAction({
  action: 'marketing.campaign-link.removed',
  targetType: CAMPAIGN_LINK_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: { campaignId: auditField.id(), active: auditField.boolean() },
});

/** Whose code a promotion is; the partner's name may be a person's, so it has no field. */
export const CampaignPartnerAdded = defineAuditAction({
  action: 'marketing.campaign-partner.added',
  targetType: CAMPAIGN_PARTNER_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: { campaignId: auditField.id(), promotionId: auditField.id() },
});

export const CampaignPartnerRenamed = defineAuditAction({
  action: 'marketing.campaign-partner.renamed',
  targetType: CAMPAIGN_PARTNER_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
});

export const CampaignPartnerRemoved = defineAuditAction({
  action: 'marketing.campaign-partner.removed',
  targetType: CAMPAIGN_PARTNER_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: { campaignId: auditField.id(), promotionId: auditField.id() },
});

const promotionIds = auditField.listOf(auditField.id(), MAX_CAMPAIGN_PROMOTIONS);

/** The promotions of a campaign were replaced as a set. */
export const CampaignPromotionsChanged = defineAuditAction({
  action: 'marketing.campaign.promotions-changed',
  targetType: CAMPAIGN_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: { promotionIds },
  after: { promotionIds },
});

/** Pages, popups, showcases and slides (by the slide's own id); each id is of one of them. */
const contentIds = auditField.listOf(auditField.id(), MAX_CAMPAIGN_CONTENT);

/** The site content of a campaign was replaced as a set. The content itself did not change. */
export const CampaignContentChanged = defineAuditAction({
  action: 'marketing.campaign.content-changed',
  targetType: CAMPAIGN_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: { contentIds },
  after: { contentIds },
});

export const auditContentOf = (refs: readonly ContentRef[]) => ({
  contentIds: refs.map((ref) => ref.slideId ?? ref.id),
});

/**
 * An admin confirmed (or corrected) the dates of an occasion in one year. The occasion is Market
 * config, so its key is not a closed code here: the target is the row's id. The instants are the
 * start of the first day and the end of the last one in the Market's zone.
 */
export const OccasionDatesConfirmed = defineAuditAction({
  action: 'marketing.occasion-dates.confirmed',
  targetType: OCCASION_DATES_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: {
    startsAt: auditField.optional(auditField.instant()),
    endsAt: auditField.optional(auditField.instant()),
  },
  after: {
    year: auditField.integer(),
    startsAt: auditField.instant(),
    endsAt: auditField.instant(),
  },
});

export const MARKETING_AUDIT_ACTIONS = [
  CampaignCreated,
  CampaignEdited,
  CampaignScheduled,
  CampaignUnscheduled,
  CampaignEnded,
  CampaignDeleted,
  CampaignPromotionsChanged,
  CampaignContentChanged,
  OccasionDatesConfirmed,
  CampaignLinkCreated,
  CampaignLinkChanged,
  CampaignLinkRemoved,
  CampaignPartnerAdded,
  CampaignPartnerRenamed,
  CampaignPartnerRemoved,
] as const;

const budgetOf = (campaign: CampaignRecord): Money | null =>
  campaign.budgetMinor === null ? null : money(campaign.budgetMinor, campaign.currency);

/** The terms of a campaign as an audit row states them (never its name). */
export function auditTermsOf(campaign: CampaignRecord) {
  return {
    status: auditCode(campaign.status),
    goal: auditCode(campaign.goal),
    kind: auditCode(campaign.kind),
    occasionYear: campaign.occasion?.year ?? null,
    startsAt: campaign.startsAt,
    endsAt: campaign.endsAt,
    budget: budgetOf(campaign),
    zoneCount: campaign.zones.length,
  };
}
export const auditStatusOf = (campaign: Pick<CampaignRecord, 'status'>) => ({
  status: auditCode(campaign.status),
});
