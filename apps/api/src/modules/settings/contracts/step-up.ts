import type { StepUpActionDeclaration } from '../../../platform/authz';

/** Switching the Offer review emergency stop (R0) on or off (`PUT settings/admin/offer-review/emergency-stop`). */
export const SETTINGS_EMERGENCY_STOP_STEP_UP = 'settings.offer-review-emergency-stop.change';
/** Changing the Offer review policy page (`PUT settings/admin/offer-review`). */
export const SETTINGS_OFFER_REVIEW_STEP_UP = 'settings.offer-review.change';

/** Raising or lifting an AI cap (`PUT settings/admin/ai-gateway/limits`); lowering needs none. */
export const SETTINGS_AI_GATEWAY_LIMITS_STEP_UP = 'settings.ai-gateway-limits.raise';
/**
 * Switching the Market's AI emergency stop off, AI on again (`PUT
 * settings/admin/ai-gateway/emergency-stop`); switching it on needs none.
 */
export const SETTINGS_AI_GATEWAY_RESUME_STEP_UP = 'settings.ai-gateway-emergency-stop.resume';
/** Any change of the Market's AI model lists, saver models or saver threshold (`PUT settings/admin/ai-models`). */
export const SETTINGS_AI_MODELS_STEP_UP = 'settings.ai-models.change';
/**
 * A change of the Mondapac Intelligence tab that sends more to the in-house model or slows its
 * rollback (`PUT settings/admin/ai-models/in-house`, G6b): a stage other than off, another model,
 * a share raised, a rollback limit or the minimum sample raised. Switching off, lowering a share
 * or tightening a limit needs none.
 */
export const SETTINGS_AI_IN_HOUSE_STEP_UP = 'settings.ai-in-house.raise';
/**
 * Starting an evaluation run of a model, after its estimate (`POST settings/admin/ai-models/
 * evaluations`, AI Gateway G4c): it spends the evaluation budget on a real model.
 */
export const SETTINGS_AI_EVALUATION_STEP_UP = 'settings.ai-evaluation.run';
/**
 * Switching a capability of the AI Gateway on (`PUT settings/admin/ai-gateway/capabilities`, G4d3);
 * switching one off needs none.
 */
export const SETTINGS_AI_CAPABILITY_RESUME_STEP_UP = 'settings.ai-capability.resume';
/**
 * Every revert of an AI setting to an earlier version from the panel (`POST
 * settings/admin/ai-gateway/revert` and `POST settings/admin/ai-models/revert`, G4d3): the only
 * way a revert may allow more AI, so it always needs the admin's fresh code (design section 8).
 */
export const SETTINGS_AI_SETTINGS_REVERT_STEP_UP = 'settings.ai-settings.revert';

/**
 * Any change of the Order acceptance settings (`PUT settings/admin/order-acceptance`, seller accept
 * flow phase 2; owner decision of 30 Nov 2026: in-place two-step code).
 */
export const SETTINGS_ORDER_ACCEPTANCE_STEP_UP = 'settings.order-acceptance.change';

/**
 * Any change of the Agents settings (`PUT settings/admin/agents`, ADR-0045 decision 9; owner
 * choice: in-place two-step code).
 */
export const SETTINGS_AGENTS_STEP_UP = 'settings.agents.change';

/**
 * Any change of the buyer reviews settings or their emergency stop (`PUT settings/admin/reviews`
 * and `PUT settings/admin/reviews/emergency-stop`, reviews v2 phase 0).
 */
export const SETTINGS_REVIEWS_STEP_UP = 'settings.reviews.change';

/**
 * Any change of the Market's blocked words list or its categories (Settings > Content > Blocked
 * words, unified blocked words phase 3): add, import, remove, move, and a category's names and
 * actions. One change can let a word through every form of the Market.
 */
export const SETTINGS_CONTENT_STEP_UP = 'settings.content.change';

/**
 * Any change of the Allergen data entry page (`PUT settings/admin/food-data`, diet and allergen
 * plan DA1): an entry method switched on or off (one sends pack photos to a model), or a label
 * threshold or the "free from" coverage changed.
 */
export const SETTINGS_FOOD_DATA_STEP_UP = 'settings.food-data.change';

/**
 * Any change of the Business details page (`PUT settings/admin/business-details`, footer
 * management phase 4): the legal name and ABN are shown on every page of the buyer site and in
 * every mail, so a hijacked session must not rebrand the company quietly (Hassan, PR 1930).
 */
export const SETTINGS_BUSINESS_DETAILS_STEP_UP = 'settings.business-details.change';
/** Opening or closing seller sign-up (`PUT settings/admin/seller-sign-up`). */
export const SETTINGS_SELLER_SIGN_UP_STEP_UP = 'settings.seller-sign-up.change';

/** Switching a courier on or off for new orders (`PUT settings/admin/couriers`). */
export const SETTINGS_COURIERS_STEP_UP = 'settings.couriers.change';

/** Starting or stopping email through Amazon SES (`PUT settings/admin/email-sending`). */
export const SETTINGS_MAIL_SENDING_STEP_UP = 'settings.mail-sending.change';

/**
 * Any change of the Buyer sign-in page (`PUT settings/admin/sign-in-methods`): it opens or closes
 * a way into every buyer's account.
 */
export const SETTINGS_SIGN_IN_METHODS_STEP_UP = 'settings.sign-in-methods.change';

/**
 * Applying a proposed value of a tax control (ADR-0073 decision 10.1): the code opens one stored
 * proposal at the setting's version it was made on, and is spent in the unit of the change, so the
 * route carries no `@RequiresStepUp`.
 */
export const SETTINGS_TAX_CONTROL_STEP_UP = 'settings.tax-control.change';

/**
 * Every change of a connection (ADR-0080 decision 7): the code opens one stored draft, or one command
 * for one service at one version, and is spent in the unit of the change, so no route carries
 * `@RequiresStepUp`.
 */
export const SETTINGS_CONNECTIONS_STEP_UP = 'settings.connections.change';

/**
 * Scheduling a change of a law and tax rule (ADR-0076): the code opens exactly the values, the start and
 * the version they follow, and is spent in the unit of the change.
 */
export const SETTINGS_LAW_RULE_SCHEDULE_STEP_UP = 'settings.law-rule.schedule';
/** Cancelling a scheduled change of a rule before its start (ADR-0076), for that change only. */
export const SETTINGS_LAW_RULE_CANCEL_STEP_UP = 'settings.law-rule.cancel';
/** Stopping the clean-up of a retention rule or ending that stop (ADR-0076): that rule, that way, once. */
export const SETTINGS_LAW_RULE_HOLD_STEP_UP = 'settings.law-rule.hold';
/** Approving what another admin proposed for a rule (ADR-0076): that proposal only. */
export const SETTINGS_LAW_RULE_APPROVE_STEP_UP = 'settings.law-rule.approve';

/**
 * The step-up actions settings owns (Hassan, PR 2b). Both are admin actions: a platform admin
 * presents a fresh two-step code (`POST identity/admin/step-up/verify`) before the change, and the
 * proof is spent in the change's own unit (ADR-0018). One change can send every new Offer of the
 * Market past the admin, or stop them all.
 */
export const SETTINGS_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  { key: SETTINGS_EMERGENCY_STOP_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
  { key: SETTINGS_OFFER_REVIEW_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
  // AI Gateway (design section 8, owner decision): only a change that allows more AI.
  {
    key: SETTINGS_AI_GATEWAY_LIMITS_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: SETTINGS_AI_GATEWAY_RESUME_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  // The External models tab (G4b): every change, since any model change can move data or cost.
  { key: SETTINGS_AI_MODELS_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
  // The Mondapac Intelligence tab (G6b): only a change that sends more to the in-house model.
  { key: SETTINGS_AI_IN_HOUSE_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
  // An evaluation run (G4c): the estimated cost is confirmed with TOTP (design section 8).
  { key: SETTINGS_AI_EVALUATION_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
  // A capability switched on, and every panel revert of an AI setting (G4d3).
  {
    key: SETTINGS_AI_CAPABILITY_RESUME_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: SETTINGS_AI_SETTINGS_REVERT_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  // Order acceptance (seller accept flow, phase 2): every change.
  {
    key: SETTINGS_ORDER_ACCEPTANCE_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  // Buyer reviews (reviews v2 phase 0): every change, the emergency stop included.
  { key: SETTINGS_REVIEWS_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
  // Blocked words and their categories (unified blocked words phase 3): every change.
  { key: SETTINGS_CONTENT_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
  // Agents (ADR-0045 decision 9): every change.
  { key: SETTINGS_AGENTS_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
  // Allergen data entry (diet and allergen plan, DA1): every change.
  { key: SETTINGS_FOOD_DATA_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
  // Seller sign-up (seller sign-up journey PR 0.4): opening and closing it.
  { key: SETTINGS_SELLER_SIGN_UP_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
  {
    key: SETTINGS_BUSINESS_DETAILS_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  // Couriers (Connections PR 6b): every change.
  { key: SETTINGS_COURIERS_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
  // Buyer sign-in providers: every change.
  { key: SETTINGS_SIGN_IN_METHODS_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
  // The tax controls (tax section PR 1.1): every change, for its own proposal only.
  {
    key: SETTINGS_TAX_CONTROL_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  // Email sending (Connections PR 9): every change of the switch.
  { key: SETTINGS_MAIL_SENDING_STEP_UP, defaultRequired: true, locked: true, audience: 'admin' },
  // Connections (ADR-0080): every change, for its own draft or command only.
  {
    key: SETTINGS_CONNECTIONS_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  // The law and tax rules (ADR-0076): every change, for its own content only.
  {
    key: SETTINGS_LAW_RULE_SCHEDULE_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  {
    key: SETTINGS_LAW_RULE_CANCEL_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  {
    key: SETTINGS_LAW_RULE_APPROVE_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
  {
    key: SETTINGS_LAW_RULE_HOLD_STEP_UP,
    defaultRequired: true,
    locked: true,
    audience: 'admin',
    subjectBound: true,
  },
];
