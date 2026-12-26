import { auditField, defineAuditAction, money } from '@mondapac/shared-kernel';
import type { Money } from '@mondapac/shared-kernel';
import { auditCode, codesOf } from './audit-codes';
import {
  CAMPAIGN_GOALS,
  CAMPAIGN_KINDS,
  CAMPAIGN_STATUSES,
  MAX_CAMPAIGN_PROMOTIONS,
  type CampaignRecord,
} from './campaign';
import {
  CAMPAIGN_EMAIL_HALTS,
  CAMPAIGN_EMAIL_CHANNELS,
  CAMPAIGN_EMAIL_KINDS,
  CAMPAIGN_EMAIL_STATUSES,
  type CampaignEmailRecord,
} from './campaign-email';
import type { MarketOccasion } from './occasion-list';
import { REFERRAL_AUDIT_ACTIONS } from './referral-audit';
import { MAX_CAMPAIGN_CONTENT, type ContentRef } from './content';

// The audited actions of marketing, registered at boot with
// `registerAuditActions('marketing', MARKETING_AUDIT_ACTIONS)`. Ids, codes, instants and money
// only: a campaign's name is free text and has no field here.

export const CAMPAIGN_TARGET = 'marketing.campaign';
export const CAMPAIGN_EMAIL_TARGET = 'marketing.campaign-email';
export const CAMPAIGN_LINK_TARGET = 'marketing.campaign-link';
export const CAMPAIGN_PARTNER_TARGET = 'marketing.campaign-partner';
export const OCCASION_TARGET = 'marketing.occasion';
export const OCCASION_DATES_TARGET = 'marketing.occasion-dates';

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
 * An admin confirmed (or corrected) the dates of an occasion in one year. An admin can add an
 * occasion, so its key is not a closed code here: the target is the row's id. The instants are the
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

/** An occasion as an audit row states it: its texts are free text and have no field. */
const occasionTerms = {
  shown: auditField.boolean(),
  leadWeeks: auditField.integer(),
  categoryCount: auditField.integer(),
};

export const OccasionAdded = defineAuditAction({
  action: 'marketing.occasion.added',
  targetType: OCCASION_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: occasionTerms,
});

export const OccasionChanged = defineAuditAction({
  action: 'marketing.occasion.changed',
  targetType: OCCASION_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: occasionTerms,
  after: { ...occasionTerms, textsChanged: auditField.boolean() },
});

/** An occasion no campaign uses was taken off the list; its row stays. */
export const OccasionRemoved = defineAuditAction({
  action: 'marketing.occasion.removed',
  targetType: OCCASION_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: occasionTerms,
});

export const auditOccasionOf = (
  one: Pick<MarketOccasion, 'shown' | 'leadWeeks' | 'categories'>,
) => ({
  shown: one.shown,
  leadWeeks: one.leadWeeks,
  categoryCount: one.categories.length,
});

const emailStatus = auditField.enumOf(codesOf(CAMPAIGN_EMAIL_STATUSES));
/** An email as an audit row states it: never its texts, nor who gets it. */
const emailTerms = {
  campaignId: auditField.id(),
  status: emailStatus,
  channel: auditField.optional(auditField.enumOf(CAMPAIGN_EMAIL_CHANNELS)),
  kind: auditField.enumOf(CAMPAIGN_EMAIL_KINDS),
  contentVersion: auditField.integer(),
  languages: auditField.integer(),
  linkId: auditField.id(),
  groupId: auditField.optional(auditField.id()),
  /** How many customers it was counted to go to; null before the count. */
  audience: auditField.optional(auditField.integer()),
};

export const CampaignEmailCreated = defineAuditAction({
  action: 'marketing.campaign-email.created',
  targetType: CAMPAIGN_EMAIL_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: emailTerms,
});

export const CampaignEmailEdited = defineAuditAction({
  action: 'marketing.campaign-email.edited',
  targetType: CAMPAIGN_EMAIL_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: emailTerms,
  after: emailTerms,
});

export const CampaignEmailDeleted = defineAuditAction({
  action: 'marketing.campaign-email.deleted',
  targetType: CAMPAIGN_EMAIL_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: emailTerms,
});

/** An admin sent the email to their own address to look at it. */
export const CampaignEmailSampleSent = defineAuditAction({
  action: 'marketing.campaign-email.sample-sent',
  targetType: CAMPAIGN_EMAIL_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: { contentVersion: auditField.integer(), languages: auditField.integer() },
});

/** An admin scheduled it; `awaiting-approval` when it goes to more than one person may mail. */
export const CampaignEmailScheduled = defineAuditAction({
  action: 'marketing.campaign-email.scheduled',
  targetType: CAMPAIGN_EMAIL_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: { ...emailTerms, sendAt: auditField.instant(), ...stepUp },
});

export const CampaignEmailApproved = defineAuditAction({
  action: 'marketing.campaign-email.approved',
  targetType: CAMPAIGN_EMAIL_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: { ...emailTerms, ...stepUp },
});

export const CampaignEmailUnscheduled = defineAuditAction({
  action: 'marketing.campaign-email.unscheduled',
  targetType: CAMPAIGN_EMAIL_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: { status: emailStatus },
  after: { status: emailStatus },
});

export const CampaignEmailStopped = defineAuditAction({
  action: 'marketing.campaign-email.stopped',
  targetType: CAMPAIGN_EMAIL_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: { status: emailStatus },
  after: { status: emailStatus },
});

/** The job started it, ended it, or gave it back to the admins, and why. */
export const CampaignEmailMoved = defineAuditAction({
  action: 'marketing.campaign-email.moved',
  targetType: CAMPAIGN_EMAIL_TARGET,
  targetId: auditField.id(),
  actors: ['system'],
  before: { status: emailStatus },
  after: {
    status: emailStatus,
    reason: auditField.optional(auditField.enumOf(CAMPAIGN_EMAIL_HALTS)),
  },
});

export const auditEmailOf = (email: CampaignEmailRecord) => ({
  campaignId: email.campaignId,
  status: auditCode(email.status),
  channel: email.channel,
  kind: email.kind,
  contentVersion: email.contentVersion,
  languages: Object.keys(email.texts).length,
  linkId: email.linkId,
  groupId: email.groupId,
  audience: email.count?.audience ?? null,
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
  OccasionAdded,
  OccasionChanged,
  OccasionRemoved,
  CampaignLinkCreated,
  CampaignLinkChanged,
  CampaignLinkRemoved,
  CampaignPartnerAdded,
  CampaignPartnerRenamed,
  CampaignPartnerRemoved,
  CampaignEmailCreated,
  CampaignEmailEdited,
  CampaignEmailDeleted,
  CampaignEmailSampleSent,
  CampaignEmailScheduled,
  CampaignEmailApproved,
  CampaignEmailUnscheduled,
  CampaignEmailStopped,
  CampaignEmailMoved,
  ...REFERRAL_AUDIT_ACTIONS,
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
