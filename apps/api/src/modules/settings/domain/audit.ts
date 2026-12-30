import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { ADMIN_ALERT_KINDS } from './definitions';
import { CONNECTION_CHANGE_ACTIONS, CONNECTION_SERVICE_CODES } from './events';
import { LAW_RULE_NAMES, LAW_RULE_OPTIONS } from './law-rules';

// The audited action of the settings module, registered at boot with
// `registerAuditActions('settings', SETTINGS_AUDIT_ACTIONS)`. Values are allow-listed enums of
// the setting definitions: no free text.

/** The audit target type of an admin-editable Market setting. */
export const SETTINGS_TARGET = 'settings.market-setting';

const VALUES = [
  'pages',
  'prev-next',
  'multi-store',
  'single-store',
  'off',
  'on',
  'fast',
  'balanced',
  'all',
  'risk-based',
  'review',
  'automatic',
  // The in-house model's stages (G6b).
  'shadow',
  'percent',
  'default',
  // Buyer reviews (reviews v2 phase 0): the status and the publish mode.
  'internal',
  'read-only',
  'publish-clean',
  'hold-text',
  'hold-all',
  // PR 1b: the title and text modes.
  'optional',
  'required',
  'none',
  'required-low-stars',
  // Order acceptance (seller accept flow phase 2): the mode ('automatic' is listed above).
  'manual',
  // Storefront product listings (lazy load phase 1): the loading style.
  'numbered',
  'load-more',
  'auto',
  // Order alerts (panel sound phase 1): the tones and the volumes.
  'rising',
  'bell',
  'phone',
  'normal',
  'loud',
  'maximum',
  // Tax settings (tax section PR 1.1): the report period.
  'month',
  'quarter',
] as const;

/** Every setting code, the audit row's target id. */
export const SETTING_TARGET_IDS = [
  'list-paging',
  'cart-mode',
  'ai-description-writer',
  // Retired in AI Gateway G4d1 (no definition, never written again); kept so the audit rows
  // written before stay described by the catalogue.
  'ai-description-writer-tier',
  'offer-review-mode',
  'offer-review-certificate-badges',
  'offer-review-emergency-stop',
  'ai-gateway-emergency-stop',
  // The AI Gateway's capability switches (G4d3).
  'ai-capability-assistant-buyer-chat',
  'ai-capability-catalog-description-writer-seller',
  'ai-capability-catalog-description-writer-admin',
  'ai-capability-assistant-seller-chat',
  'ai-capability-assistant-seller-extract',
  'ai-capability-assistant-seller-read-file',
  'ai-capability-catalog-label-read',
  'ai-capability-assistant-buyer-read-list',
  // The in-house model's stage per task type (G6b).
  'ai-in-house-stage-chat',
  'ai-in-house-stage-extract',
  'ai-in-house-stage-write',
  'ai-in-house-stage-vision',
  // Buyer reviews (reviews v2 phase 0).
  'reviews-status',
  'reviews-emergency-stop',
  'reviews-product-reviews',
  'reviews-seller-ratings',
  'reviews-seller-reply',
  'reviews-seller-report',
  'reviews-publish-mode',
  'reviews-check-profanity',
  'reviews-check-phone-number',
  'reviews-check-email-address',
  'reviews-check-web-address',
  'reviews-check-street-address',
  'reviews-check-markup',
  'reviews-check-repeated-text',
  // PR 1b.
  'reviews-title-mode',
  'reviews-text-mode',
  'reviews-refunded-orders',
  'reviews-pickup-orders',
  'reviews-anonymous',
  'reviews-question-as-described',
  'reviews-question-arrived-ok',
  'reviews-arrived-reason-damaged',
  'reviews-arrived-reason-missing-items',
  'reviews-arrived-reason-temperature',
  'reviews-arrived-reason-other',
  // Order acceptance (seller accept flow phase 2).
  'order-acceptance-mode',
  // Stores' own opening hours at checkout (ADR-0064, seller panel upgrade PR 1.2).
  'order-acceptance-store-hours',
  // Phase 3.
  'reviews-buyer-report',
  'reviews-buyer-report-reason-personal-information',
  'reviews-buyer-report-reason-abusive',
  'reviews-buyer-report-reason-irrelevant',
  'reviews-buyer-report-reason-fake',
  'reviews-quick-tags',
  'reviews-quick-tag-fresh',
  'reviews-quick-tag-well-packed',
  'reviews-quick-tag-arrived-cold',
  'reviews-quick-tag-good-value',
  'reviews-quick-tag-would-buy-again',
  'reviews-quick-tag-short-dated',
  'reviews-quick-tag-damaged',
  'reviews-quick-tag-not-fresh',
  'reviews-photos',
  // The lawyer's answer 15.
  'reviews-hide-disputed-illness',
  // The footer's social media switches (footer pages, phase 4).
  'social-instagram-enabled',
  'social-facebook-enabled',
  'social-tiktok-enabled',
  'social-youtube-enabled',
  'social-x-enabled',
  'social-linkedin-enabled',
  'social-pinterest-enabled',
  'social-whatsapp-enabled',
  'social-telegram-enabled',
  // Agents (ADR-0045 decision 9, phase 2 B1).
  'agents-enabled',
  'agents-payout-automatic',
  'agents-payout-manual',
  // Storefront product listings (lazy load phase 1).
  'storefront-listing-style',
  // Allergen data entry (diet and allergen plan, DA1).
  'food-buyer-display',
  'food-entry-label-photo',
  'food-entry-barcode',
  // Order alerts (panel sound phase 1).
  'order-alerts-tone',
  'order-alerts-volume',
  'order-alerts-repeat',
  'order-alerts-outside-hours',
  'order-alerts-seller-off',
  'order-alerts-counter-screen',
  'order-alerts-phone-notifications',
  'buyer-sign-in-google',
  'buyer-sign-in-facebook',
  // Seller sign-up open or closed (seller sign-up journey PR 0.4).
  'seller-sign-up',
  // Whether the business register is asked (Connections PR 2).
  'seller-register-lookup',
  // Whether unfinished applications are reminded (seller sign-up journey PR 4.1).
  'seller-application-reminders',
  // Whether a courier takes new orders (Connections PR 6b).
  'courier-mondapac-drive',
  'courier-uber-direct',
  'courier-zoom2u',
  'courier-doordash-drive',
  'courier-auspost',
  // Whether email goes out through Amazon SES (Connections PR 9).
  'mail-sending-ses',
  // Tax settings (tax section PR 1.1).
  'tax-report-period',
  'tax-second-admin',
] as const;

/** Every AI cap code (AI Gateway, G4), the target id of its audit row. */
export const AI_CAP_TARGET_IDS = [
  'ai-cap-market-day',
  'ai-cap-market-month',
  'ai-cap-capability-day',
  'ai-cap-seller-day',
  'ai-cap-guest-day',
  'ai-cap-evaluation-month',
  'ai-cap-buyer-chat-day',
  'ai-cap-buyer-chat-month',
] as const;

/** Every AI model list and saver model code (AI Gateway G4b), the target id of its audit row. */
export const AI_MODEL_TARGET_IDS = [
  'ai-models-chat',
  'ai-models-extract',
  'ai-models-write',
  'ai-models-vision',
  'ai-saver-chat',
  'ai-saver-extract',
  'ai-saver-write',
  'ai-saver-vision',
] as const;

/** The in-house model of each task type (G6b), the target id of its audit row. */
export const AI_IN_HOUSE_MODEL_TARGET_IDS = [
  'ai-in-house-model-chat',
  'ai-in-house-model-extract',
  'ai-in-house-model-write',
  'ai-in-house-model-vision',
] as const;

/** Every whole number setting code, the target id of its audit row. */
export const NUMBER_SETTING_TARGET_IDS = [
  'ai-saver-percent',
  'offer-review-probation-offers',
  'offer-review-reference-sellers',
  'offer-review-price-band',
  'offer-review-sampling',
  'offer-review-backlog-count',
  'offer-review-backlog-hours',
  // The in-house model's shares and auto-rollback limits (G6b).
  'ai-in-house-shadow-chat',
  'ai-in-house-shadow-extract',
  'ai-in-house-shadow-write',
  'ai-in-house-shadow-vision',
  'ai-in-house-rollout-chat',
  'ai-in-house-rollout-extract',
  'ai-in-house-rollout-write',
  'ai-in-house-rollout-vision',
  'ai-in-house-rollback-errors',
  'ai-in-house-rollback-guard',
  'ai-in-house-rollback-sample',
  // Buyer reviews (reviews v2 phase 0).
  'reviews-review-window-days',
  'reviews-edit-window-days',
  'reviews-title-max-length',
  'reviews-body-max-length',
  'reviews-repeated-char-run',
  'reviews-repeated-word-share',
  'reviews-daily-cap',
  'reviews-reply-edit-window-days',
  'reviews-reply-max-length',
  // PR 1b.
  'reviews-title-min-length',
  'reviews-body-min-length',
  // Order acceptance (seller accept flow phase 2).
  'order-acceptance-fast-minutes',
  'order-acceptance-business-minutes',
  'order-acceptance-fast-target-minutes',
  'order-acceptance-business-target-minutes',
  'order-ready-grace-hours',
  'order-acceptance-reminder-minutes',
  // The limits of the stores' own hours and status (ADR-0064, seller panel upgrade PR 1.7).
  'store-hours-pause-max-hours',
  'store-hours-closed-days-max',
  'store-hours-pickup-days-ahead',
  'store-hours-periods-per-day',
  'store-hours-special-days',
  // Reviews v2 phase 3.
  'reviews-buyer-report-threshold',
  'reviews-quick-tags-max',
  // Reviews v2 phase 6.
  'reviews-photos-max',
  // The lawyer's answer 15.
  'reviews-disputed-illness-check-hours',
  // Agents (ADR-0045 decision 9, phase 2 B1).
  'agents-default-rate-bps',
  'agents-max-rate-bps',
  'agents-code-ttl-hours',
  'agents-code-max-ttl-hours',
  'agents-referral-backdate-days',
  'agents-statement-close-day',
  'agents-statement-min-amount',
  'agents-negative-balance-alert-months',
  'agents-payout-day',
  'agents-conversation-writes-per-hour',
  // Storefront product listings (lazy load phase 1).
  'storefront-listing-page-size',
  'storefront-listing-auto-loads',
  'storefront-listing-max-products',
  // Allergen data entry thresholds (diet and allergen plan, DA1).
  'food-low-sugar-max-g',
  'food-low-salt-max-mg',
  'food-low-carb-max-g',
  'food-free-from-coverage-percent',
  // Order alerts and Admin alerts (panel sound phase 1).
  'order-alerts-first-seconds',
  'order-alerts-later-seconds',
  'order-alerts-silence-minutes',
  'admin-alerts-rings',
  // Tax settings (tax section PR 1.1).
  // No longer written: the rule `seller-registration-warning` holds it. Kept for the rows there are.
  'tax-seller-warning-percent',
  'tax-difference-days',
  // Seller sign-up journey PR 2.4a.
  'seller-application-answer-days',
] as const;

/** An admin changed a Market setting. */
export const MarketSettingChanged = defineAuditAction({
  action: 'settings.market-setting.changed',
  targetType: SETTINGS_TARGET,
  targetId: auditField.enumOf(SETTING_TARGET_IDS),
  actors: ['authenticated'],
  before: { value: auditField.enumOf(VALUES) },
  after: { value: auditField.enumOf(VALUES), version: auditField.integer() },
});

/** An admin changed a whole number Market setting (its value is a number, not a choice). */
export const MarketNumberSettingChanged = defineAuditAction({
  action: 'settings.market-setting.number-changed',
  targetType: SETTINGS_TARGET,
  targetId: auditField.enumOf(NUMBER_SETTING_TARGET_IDS),
  actors: ['authenticated'],
  before: { value: auditField.integer() },
  after: { value: auditField.integer(), version: auditField.integer() },
});

/**
 * An admin changed the Market's monthly revenue target (an amount, so not one of the enum values
 * above): the target before and after (null: none set) as money, and the new version.
 */
export const MonthlyRevenueTargetChanged = defineAuditAction({
  action: 'settings.monthly-revenue-target.changed',
  targetType: SETTINGS_TARGET,
  targetId: auditField.enumOf(['monthly-revenue-target'] as const),
  actors: ['authenticated'],
  before: { target: auditField.optional(auditField.money()) },
  after: { target: auditField.optional(auditField.money()), version: auditField.integer() },
});

/**
 * An admin changed an AI budget cap of the Market (AI Gateway, design section 11): the cap before
 * and after in US micro-dollars (absent: no cap) and the new version.
 */
export const AiCapChanged = defineAuditAction({
  action: 'settings.ai-cap.changed',
  targetType: SETTINGS_TARGET,
  targetId: auditField.enumOf(AI_CAP_TARGET_IDS),
  actors: ['authenticated'],
  before: { microUsd: auditField.optional(auditField.integer()) },
  after: { microUsd: auditField.optional(auditField.integer()), version: auditField.integer() },
});

/**
 * An admin changed a task type's AI model list or saver model (AI Gateway G4b): how many models
 * before and after (a saver model: 0 or 1) and the new version. The families themselves are on the
 * setting's history row (who, when, before, after); the audit row holds no free text (ADR-0009).
 */
export const AiModelsChanged = defineAuditAction({
  action: 'settings.ai-models.changed',
  targetType: SETTINGS_TARGET,
  targetId: auditField.enumOf(AI_MODEL_TARGET_IDS),
  actors: ['authenticated'],
  before: { models: auditField.integer() },
  after: { models: auditField.integer(), version: auditField.integer() },
});

/**
 * An admin changed a task type's in-house model (Mondapac Intelligence, G6b): whether a model was
 * set before and after (0 or 1), whether the version changed from one model to another (a
 * rollback to the previous version, or a new one: Mohammad, G6b review 4), and the new version.
 * The families are on the setting's history row; the audit row holds no free text (ADR-0009).
 */
export const AiInHouseModelChanged = defineAuditAction({
  action: 'settings.ai-in-house-model.changed',
  targetType: SETTINGS_TARGET,
  targetId: auditField.enumOf(AI_IN_HOUSE_MODEL_TARGET_IDS),
  actors: ['authenticated'],
  before: { models: auditField.integer() },
  after: {
    models: auditField.integer(),
    versionChanged: auditField.boolean(),
    version: auditField.integer(),
  },
});

/** The audit target type of an AI evaluation run (AI Gateway G4c); the target id is the run's. */
export const AI_EVALUATION_RUN_TARGET = 'settings.ai-evaluation-run';

/**
 * An admin asked for an evaluation run of a model in the Market (AI Gateway G4c, design section 8),
 * having confirmed its estimate with a fresh two-step code. Numbers only: how many capabilities
 * and samples and the estimate confirmed. The model (provider and family) and the admin are on
 * the run's own row, which this row names; the audit row holds no free text (ADR-0009).
 */
export const AiEvaluationRequested = defineAuditAction({
  action: 'settings.ai-evaluation.requested',
  targetType: AI_EVALUATION_RUN_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    capabilities: auditField.integer(),
    samples: auditField.integer(),
    estimateMicroUsd: auditField.integer(),
  },
});

/**
 * An admin cancelled a queued or running evaluation run of the Market (G4c; Hassan, PR 1367 L2).
 * The run's id only; its model and state are on its own row. No free text (ADR-0009).
 */
export const AiEvaluationCancelled = defineAuditAction({
  action: 'settings.ai-evaluation.cancelled',
  targetType: AI_EVALUATION_RUN_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
});

/** The audit target type of a playground run (G4c): the target id is the admin account's. */
export const AI_PLAYGROUND_TARGET = 'settings.ai-playground';

/**
 * An admin ran one evaluation sample on models side by side in the playground (G4c; Hassan, PR
 * 1367 L2). Numbers only: how many models were called and what the calls spent (not a
 * product Cost, ADR-0024: the field avoids the name). The capability,
 * the sample and the models are not kept, nor any text (ADR-0009); nothing else is stored.
 */
export const AiPlaygroundRun = defineAuditAction({
  action: 'settings.ai-playground.run',
  targetType: AI_PLAYGROUND_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    families: auditField.integer(),
    spentMicroUsd: auditField.integer(),
  },
});

/**
 * An admin chose the customer group of the reviews team accounts (reviews v2 phase 0, PR 1b): the
 * group before and after (absent: none) and the new version. Ids only.
 */
export const ReviewsTeamGroupChanged = defineAuditAction({
  action: 'settings.reviews-team-group.changed',
  targetType: SETTINGS_TARGET,
  targetId: auditField.enumOf(['reviews-team-group'] as const),
  actors: ['authenticated'],
  before: { groupId: auditField.optional(auditField.id()) },
  after: { groupId: auditField.optional(auditField.id()), version: auditField.integer() },
});

/** The audit target type of a reviews blocked word (PR 1b); the target id is the word's row. */
export const REVIEWS_BLOCKED_WORD_TARGET = 'settings.reviews-blocked-word';

/**
 * An admin added a word to, or removed one from, the Market's reviews blocked words (PR 1b), or
 * the seed job (the system actor) added a starter word. The
 * word's row id only: the word and its language are on that row (who added it, who removed it,
 * when), never in the audit row (no free text, ADR-0009).
 */
export const ReviewsBlockedWordAdded = defineAuditAction({
  action: 'settings.reviews-blocked-word.added',
  targetType: REVIEWS_BLOCKED_WORD_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated', 'system'],
});

export const ReviewsBlockedWordRemoved = defineAuditAction({
  action: 'settings.reviews-blocked-word.removed',
  targetType: REVIEWS_BLOCKED_WORD_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
});

/**
 * Unified blocked words phase 3: an admin moved a word to another category (the word's row id), or
 * made, changed, archived or restored a category (the category's id). Ids only: no word and no
 * category name is in an audit row (ADR-0009).
 */
export const BlockedWordCategoryChanged = defineAuditAction({
  action: 'settings.blocked-word.category-changed',
  targetType: REVIEWS_BLOCKED_WORD_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
});

export const BLOCKED_WORD_CATEGORY_TARGET = 'settings.blocked-word-category';

export const BlockedWordCategoryMade = defineAuditAction({
  action: 'settings.blocked-word-category.made',
  targetType: BLOCKED_WORD_CATEGORY_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
});

export const BlockedWordCategoryEdited = defineAuditAction({
  action: 'settings.blocked-word-category.edited',
  targetType: BLOCKED_WORD_CATEGORY_TARGET,
  targetId: auditField.id(),
  after: { version: auditField.integer() },
  actors: ['authenticated'],
});

export const BlockedWordCategoryArchived = defineAuditAction({
  action: 'settings.blocked-word-category.archived',
  targetType: BLOCKED_WORD_CATEGORY_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
});

export const BlockedWordCategoryRestored = defineAuditAction({
  action: 'settings.blocked-word-category.restored',
  targetType: BLOCKED_WORD_CATEGORY_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
});

/**
 * An admin changed the Order acceptance business days: the ISO weekdays (1 Monday to 7 Sunday)
 * before and after, and the new version. A list of numbers, not the stored text (no free text).
 */
export const OrderAcceptanceBusinessDaysChanged = defineAuditAction({
  action: 'settings.order-acceptance-business-days.changed',
  targetType: SETTINGS_TARGET,
  targetId: auditField.enumOf(['order-acceptance-business-days'] as const),
  actors: ['authenticated'],
  before: { days: auditField.listOf(auditField.integer(), 7) },
  after: { days: auditField.listOf(auditField.integer(), 7), version: auditField.integer() },
});

/**
 * An admin changed when the Order acceptance business hours open or close: the local time before
 * and after as minutes after midnight (09:00 is 540), and the new version.
 */
export const OrderAcceptanceHoursChanged = defineAuditAction({
  action: 'settings.order-acceptance-hours.changed',
  targetType: SETTINGS_TARGET,
  targetId: auditField.enumOf(['order-acceptance-opens', 'order-acceptance-closes'] as const),
  actors: ['authenticated'],
  before: { minuteOfDay: auditField.integer() },
  after: { minuteOfDay: auditField.integer(), version: auditField.integer() },
});

/** An admin changed the extra minutes a busy store chooses from: the steps before and after. */
export const StoreHoursBusyStepsChanged = defineAuditAction({
  action: 'settings.store-hours-busy-steps.changed',
  targetType: SETTINGS_TARGET,
  targetId: auditField.enumOf(['store-hours-busy-steps'] as const),
  actors: ['authenticated'],
  before: { minutes: auditField.listOf(auditField.integer(), 6) },
  after: { minutes: auditField.listOf(auditField.integer(), 6), version: auditField.integer() },
});

/** An admin changed which admin notices are urgent: the notice kinds before and after. */
export const AdminAlertsUrgentChanged = defineAuditAction({
  action: 'settings.admin-alerts-urgent.changed',
  targetType: SETTINGS_TARGET,
  targetId: auditField.enumOf(['admin-alerts-urgent'] as const),
  actors: ['authenticated'],
  before: {
    kinds: auditField.listOf(auditField.enumOf(ADMIN_ALERT_KINDS), ADMIN_ALERT_KINDS.length),
  },
  after: {
    kinds: auditField.listOf(auditField.enumOf(ADMIN_ALERT_KINDS), ADMIN_ALERT_KINDS.length),
    version: auditField.integer(),
  },
});

/**
 * The footer links, the business details and the buyer food texts, the audit row's target id (a test checks it against
 * the definitions).
 */
export const TEXT_SETTING_TARGET_IDS = [
  'social-instagram-url',
  'social-facebook-url',
  'social-tiktok-url',
  'social-youtube-url',
  'social-x-url',
  'social-linkedin-url',
  'social-pinterest-url',
  'social-whatsapp-url',
  'social-telegram-url',
  'business-legal-name',
  'business-trading-name',
  'company-abn',
  'business-address-street',
  'business-address-city',
  'business-address-state',
  'business-address-postcode',
  'business-address-country',
  'food-text-match',
  'food-text-clash-allergy-contains',
  'food-text-clash-allergy-may-contain',
  'food-text-clash-preference-contains',
  'food-text-not-recorded',
  'food-text-checking',
  'food-text-unconfirmed',
  'food-text-unknown',
  'food-text-cart-count',
  'food-text-cart-footer',
  'food-text-cart-unknown',
  'food-text-cart-line-unknown',
] as const;

/**
 * An admin changed a footer link or a business detail (footer pages phase 4, footer management
 * phase 4): whether a value is set before and after, and the new version. The text itself is on
 * the setting's history row; the audit row holds no free text (ADR-0009).
 */
export const MarketTextSettingChanged = defineAuditAction({
  action: 'settings.market-text-setting.changed',
  targetType: SETTINGS_TARGET,
  targetId: auditField.enumOf(TEXT_SETTING_TARGET_IDS),
  actors: ['authenticated'],
  before: { set: auditField.boolean() },
  after: { set: auditField.boolean(), version: auditField.integer() },
});

/**
 * An admin changed the sales total at which sellers are warned to register for tax (null: none). Written
 * until the rule `seller-registration-warning` took its place; kept so that old rows stay readable.
 */
export const TaxSellerThresholdChanged = defineAuditAction({
  action: 'settings.tax-seller-threshold.changed',
  targetType: SETTINGS_TARGET,
  targetId: auditField.enumOf(['tax-seller-threshold'] as const),
  actors: ['authenticated'],
  before: { threshold: auditField.optional(auditField.money()) },
  after: { threshold: auditField.optional(auditField.money()), version: auditField.integer() },
});

export const TAX_SETTING_PROPOSAL_TARGET = 'settings.tax-setting-proposal';

/** What a tax control stands at: the days, or whether a second admin is required. */
const TAX_CONTROL = {
  differenceDays: auditField.optional(auditField.integer()),
  secondAdminRequired: auditField.optional(auditField.boolean()),
  settingVersion: auditField.integer(),
};

/** An admin proposed another value for a tax control. Nothing has changed yet. */
export const TaxSettingProposed = defineAuditAction({
  action: 'settings.tax-setting.proposed',
  targetType: TAX_SETTING_PROPOSAL_TARGET,
  actors: ['authenticated'],
  before: TAX_CONTROL,
  after: {
    ...TAX_CONTROL,
    reasonGiven: auditField.boolean(),
    /** The open proposal this one takes the place of. */
    replacedProposalId: auditField.optional(auditField.id()),
  },
});

/** An admin withdrew a proposal: the control stays as it is. */
export const TaxSettingWithdrawn = defineAuditAction({
  action: 'settings.tax-setting.withdrawn',
  targetType: TAX_SETTING_PROPOSAL_TARGET,
  actors: ['authenticated'],
});

/** A proposal was approved with a two-step code and its value is in force. */
export const TaxSettingApplied = defineAuditAction({
  action: 'settings.tax-setting.applied',
  targetType: TAX_SETTING_PROPOSAL_TARGET,
  actors: ['authenticated'],
  before: TAX_CONTROL,
  after: {
    ...TAX_CONTROL,
    proposedBy: auditField.id(),
    decision: auditField.enumOf(['single-admin', 'second-admin'] as const),
    reasonGiven: auditField.boolean(),
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/** What the last test of the values said; `not-tested` also where no values are in force. */
const CONNECTION_TESTS = ['working', 'refused', 'no-answer', 'not-tested'] as const;

export const CONNECTION_TARGET = 'settings.connection';
export const CONNECTION_DRAFT_TARGET = 'settings.connection-draft';

/** An admin entered values for an outside service. Nothing is in force yet; never the values. */
export const ConnectionDrafted = defineAuditAction({
  action: 'settings.connection.drafted',
  targetType: CONNECTION_DRAFT_TARGET,
  actors: ['authenticated'],
  after: {
    service: auditField.enumOf(CONNECTION_SERVICE_CODES),
    seenVersion: auditField.integer(),
    test: auditField.enumOf(CONNECTION_TESTS),
  },
});

/** The key of an outside service was saved, replaced, restored or removed; never the key. */
export const ConnectionChanged = defineAuditAction({
  action: 'settings.connection.changed',
  targetType: CONNECTION_TARGET,
  actors: ['authenticated'],
  before: { version: auditField.integer(), set: auditField.boolean() },
  after: {
    service: auditField.enumOf(CONNECTION_SERVICE_CODES),
    action: auditField.enumOf(CONNECTION_CHANGE_ACTIONS),
    version: auditField.integer(),
    set: auditField.boolean(),
    test: auditField.enumOf(CONNECTION_TESTS),
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

export const LAW_RULE_VERSION_TARGET = 'settings.law-rule-version';

/**
 * A rule's numbers and its choices, each in the order of the fields in `LAW_RULES`; both empty: nothing
 * applied, or unreadable.
 */
const LAW_RULE_VALUES = {
  values: auditField.listOf(auditField.integer(), 4),
  choices: auditField.listOf(auditField.enumOf(LAW_RULE_OPTIONS), 4),
};
const LAW_RULE_APPROVED = {
  rule: auditField.enumOf(LAW_RULE_NAMES),
  /** Whoever proposed it; the actor of the entry decided it. */
  proposedBy: auditField.id(),
  /** What was approved; absent: one admin decided alone. */
  proposalId: auditField.optional(auditField.id()),
  decision: auditField.enumOf(['single-admin', 'second-admin'] as const),
  reasonGiven: auditField.boolean(),
  stepUpSessionId: auditField.id(),
  stepUpVerifiedAt: auditField.instant(),
};

/** An admin scheduled a change of a law and tax rule with a two-step code (ADR-0076). */
export const LawRuleScheduled = defineAuditAction({
  action: 'settings.law-rule.scheduled',
  targetType: LAW_RULE_VERSION_TARGET,
  actors: ['authenticated'],
  before: { ...LAW_RULE_VALUES, followedVersionId: auditField.optional(auditField.id()) },
  after: {
    ...LAW_RULE_VALUES,
    startsAt: auditField.instant(),
    startsNow: auditField.boolean(),
    /** The notice this change needed: 0 for one that takes nothing away. */
    noticeHours: auditField.integer(),
    ...LAW_RULE_APPROVED,
  },
});

/** An admin cancelled a scheduled change before its start: what it follows stays. */
export const LawRuleCancelled = defineAuditAction({
  action: 'settings.law-rule.cancelled',
  targetType: LAW_RULE_VERSION_TARGET,
  actors: ['authenticated'],
  before: { ...LAW_RULE_VALUES, startsAt: auditField.instant() },
  after: LAW_RULE_APPROVED,
});

export const LAW_RULE_HOLD_TARGET = 'settings.law-rule-hold';

/** An admin stopped the clean-up of a retention rule (a legal hold), or ended that stop (ADR-0076). */
export const LawRuleHoldDecided = defineAuditAction({
  action: 'settings.law-rule-hold.decided',
  targetType: LAW_RULE_HOLD_TARGET,
  actors: ['authenticated'],
  before: { held: auditField.boolean() },
  after: { held: auditField.boolean(), effectiveAt: auditField.instant(), ...LAW_RULE_APPROVED },
});

export const LAW_RULE_PROPOSAL_TARGET = 'settings.law-rule-proposal';

/** An admin proposed a change of a rule, its cancellation or the end of a hold for a second admin. */
export const LawRuleProposed = defineAuditAction({
  action: 'settings.law-rule-proposal.made',
  targetType: LAW_RULE_PROPOSAL_TARGET,
  actors: ['authenticated'],
  after: {
    rule: auditField.enumOf(LAW_RULE_NAMES),
    kind: auditField.enumOf(['schedule', 'cancel', 'release'] as const),
    ...LAW_RULE_VALUES,
    /** The start that was asked for; absent: as soon as it is approved. */
    startsAt: auditField.optional(auditField.instant()),
    followsId: auditField.optional(auditField.id()),
    /** The last decision about the hold it would end. */
    holdSeq: auditField.optional(auditField.integer()),
    /** What it would cancel. */
    versionId: auditField.optional(auditField.id()),
    reasonGiven: auditField.boolean(),
  },
});

/** An admin withdrew a proposal: the rule stays as it is. */
export const LawRuleProposalWithdrawn = defineAuditAction({
  action: 'settings.law-rule-proposal.withdrawn',
  targetType: LAW_RULE_PROPOSAL_TARGET,
  actors: ['authenticated'],
  after: { rule: auditField.enumOf(LAW_RULE_NAMES) },
});

export const SETTINGS_AUDIT_ACTIONS = [
  ConnectionChanged,
  ConnectionDrafted,
  LawRuleCancelled,
  LawRuleHoldDecided,
  LawRuleProposalWithdrawn,
  LawRuleProposed,
  LawRuleScheduled,
  AdminAlertsUrgentChanged,
  AiCapChanged,
  AiEvaluationCancelled,
  AiEvaluationRequested,
  AiInHouseModelChanged,
  AiModelsChanged,
  AiPlaygroundRun,
  MarketSettingChanged,
  MarketNumberSettingChanged,
  MarketTextSettingChanged,
  MonthlyRevenueTargetChanged,
  OrderAcceptanceBusinessDaysChanged,
  StoreHoursBusyStepsChanged,
  OrderAcceptanceHoursChanged,
  ReviewsBlockedWordAdded,
  ReviewsBlockedWordRemoved,
  BlockedWordCategoryChanged,
  BlockedWordCategoryMade,
  BlockedWordCategoryEdited,
  BlockedWordCategoryArchived,
  BlockedWordCategoryRestored,
  ReviewsTeamGroupChanged,
  TaxSellerThresholdChanged,
  TaxSettingApplied,
  TaxSettingProposed,
  TaxSettingWithdrawn,
] as const;
