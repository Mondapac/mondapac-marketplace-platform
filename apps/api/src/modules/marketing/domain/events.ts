import { defineEvent, eventField } from '@mondapac/shared-kernel';
import type { EventDefinition } from '@mondapac/shared-kernel';

// The events marketing publishes: ids and codes only, never a campaign's name or an amount. The
// catalogue snapshot (`test/contracts/event-catalogue.snapshot.json`) changes with every type.

export const CAMPAIGN_BUDGET_ALERTS = ['near-limit', 'used-up'] as const;
export type CampaignBudgetAlert = (typeof CAMPAIGN_BUDGET_ALERTS)[number];

/**
 * A running campaign reached 80% of its budget, or used it up and its promotions were stopped. Each
 * alert is its own aggregate (a fresh id, version 1): the check does not raise the campaign's
 * version. Notifications turns it into one admin notice.
 */
export const CampaignBudgetAlerted = defineEvent({
  type: 'marketing.campaign-budget-alert.v1',
  aggregateType: 'campaign-budget-alert',
  payload: {
    campaignId: eventField.id(),
    alert: eventField.enumOf(CAMPAIGN_BUDGET_ALERTS),
  },
});

/** Every event marketing publishes, registered by `MarketingModule`. */
export const MARKETING_EVENTS: readonly EventDefinition[] = [CampaignBudgetAlerted];
