import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';

// The buyer assistant's per-Market settings (plan section 11): what a platform admin may tune.
// The guardrails (numbers only from server cards, certification only from evaluateClaim, no
// mutating tool, never payment, refunds, orders, addresses, accounts, discount codes or Cost) and
// the model API key are deliberately not settings. The chat's models are the Market's list for the
// chat task type in the AI Gateway settings (the model tier setting went in AI Gateway G4d1), and
// its spend caps are the gateway's caps `ai-cap-buyer-chat-day` and `-month` (AI Gateway G4d2).
// Every default is the recommended option, and the assistant ships off.

export const AUDIENCES = ['internal', 'percent', 'all'] as const;
export const SCOPES = ['read-only', 'cart-suggestions'] as const;
export const USER_GROUPS = ['guests-and-customers', 'customers-only'] as const;
export const RETENTIONS = ['none', '30-days', '12-months'] as const;
export const REPLY_LANGUAGES = ['buyer', 'english'] as const;
export const SUPPORT_HANDOFFS = ['email-link', 'in-panel-form'] as const;

export type Audience = (typeof AUDIENCES)[number];
export type Scope = (typeof SCOPES)[number];
export type UserGroup = (typeof USER_GROUPS)[number];
export type Retention = (typeof RETENTIONS)[number];
export type ReplyLanguage = (typeof REPLY_LANGUAGES)[number];
export type SupportHandoff = (typeof SUPPORT_HANDOFFS)[number];

/**
 * Options shown in the panel but not selectable yet: the in-window support form waits for its
 * own package. Cart suggestions became selectable with stage 1 S1-B1 (the default stays
 * `read-only`).
 */
export const UNAVAILABLE_OPTIONS = Object.freeze({
  scope: [] as readonly Scope[],
  supportHandoff: ['in-panel-form'] as readonly SupportHandoff[],
});

export interface AssistantSettings {
  /** The kill switch: off hides the assistant at once, without a release. */
  readonly enabled: boolean;
  readonly audience: Audience;
  /** 1 to 100 when `audience` is `percent`, else null. */
  readonly audiencePercent: number | null;
  readonly scope: Scope;
  readonly users: UserGroup;
  /** Messages a guest may send in 10 minutes. */
  readonly guestMessageLimit: number;
  /** Messages a signed-in customer may send in 10 minutes. */
  readonly customerMessageLimit: number;
  /** For signed-in customers; a guest's conversation is kept 30 days at most whatever this says. */
  readonly retention: Retention;
  readonly replyLanguage: ReplyLanguage;
  readonly supportHandoff: SupportHandoff;
  /**
   * "Basket proposals from a list": the assistant may plan a typed or pasted shopping list into
   * a basket card (`plan_basket`). Off by default; it adds nothing to a cart by itself.
   */
  readonly basketProposals: boolean;
  /**
   * "Diet and allergy basket" (stage 5): a basket plan may leave out products by the buyer's
   * allergens and diets, read only from catalog's recorded facts, and a signed-in buyer's saved
   * food preferences (DA5) are applied to it. Off by default; works only with `basketProposals`.
   */
  readonly dietBasket: boolean;
  /**
   * Economic basket (stage 2): a plan may take the `cheapest` goal and a budget. Works only with
   * `basketProposals` on. Off by default; it adds nothing to a cart by itself.
   */
  readonly economicBasket: boolean;
  /**
   * "Read photo of a list" (stage 3): a buyer may send a photo of a shopping list, read by the
   * model into lines the buyer checks before they go to the basket planner. Off by default; it
   * works only while "Basket proposals from a list" is on as well.
   */
  readonly listPhotos: boolean;
  /** Photos of a list a guest may send in an hour (0: none). */
  readonly guestPhotoLimit: number;
  /** Photos of a list a signed-in customer may send in an hour (0: none). */
  readonly customerPhotoLimit: number;
  /**
   * Buyer services (stage 4), each off by default: "Check delivery area" (`check_delivery_area`),
   * "Rating summaries" (`review_summary`) and "Current offers" (`list_offers`). Read only; each
   * answer is a card built from the owning module's read.
   */
  readonly deliveryAreaCheck: boolean;
  readonly reviewSummaries: boolean;
  readonly offersList: boolean;
  /**
   * "Order status" (`order_status`, stage 4 S4-2): a signed-in buyer may see where their own
   * orders stand. Off by default. Read only; never another buyer's order.
   */
  readonly orderStatus: boolean;
  /** null: the storefront shows its own default welcome text. */
  readonly welcomeText: string | null;
}

export const SETTING_FIELDS = [
  'enabled',
  'audience',
  'audiencePercent',
  'scope',
  'users',
  'guestMessageLimit',
  'customerMessageLimit',
  'retention',
  'replyLanguage',
  'supportHandoff',
  'basketProposals',
  'dietBasket',
  'economicBasket',
  'listPhotos',
  'guestPhotoLimit',
  'customerPhotoLimit',
  'deliveryAreaCheck',
  'reviewSummaries',
  'offersList',
  'orderStatus',
  'welcomeText',
] as const satisfies readonly (keyof AssistantSettings)[];

/** Version 0: what is in force before an admin saves anything. */
export const DEFAULT_ASSISTANT_SETTINGS: AssistantSettings = Object.freeze({
  enabled: false,
  audience: 'internal',
  audiencePercent: null,
  scope: 'read-only',
  users: 'guests-and-customers',
  guestMessageLimit: 20,
  customerMessageLimit: 40,
  retention: '30-days',
  replyLanguage: 'buyer',
  supportHandoff: 'email-link',
  basketProposals: false,
  dietBasket: false,
  economicBasket: false,
  listPhotos: false,
  guestPhotoLimit: 2,
  customerPhotoLimit: 5,
  deliveryAreaCheck: false,
  reviewSummaries: false,
  offersList: false,
  orderStatus: false,
  welcomeText: null,
});

/** The buyer service switches (stage 4): booleans, every one required in a full settings object. */
export const SERVICE_FIELDS = [
  'deliveryAreaCheck',
  'reviewSummaries',
  'offersList',
  'orderStatus',
] as const;

export const BOUNDS = Object.freeze({
  audiencePercent: { min: 1, max: 100 },
  guestMessageLimit: { min: 5, max: 60 },
  customerMessageLimit: { min: 5, max: 120 },
  guestPhotoLimit: { min: 0, max: 20 },
  customerPhotoLimit: { min: 0, max: 20 },
  welcomeTextLength: 200,
});

export interface FieldError {
  readonly path: string;
  readonly code: 'type' | 'range' | 'format' | 'unavailable';
}

// Controls, invisible format characters (bidirectional marks, overrides and isolates: a visual
// spoof), line and paragraph separators, and markup characters. The zero-width non-joiner
// (U+200C) stays allowed: Persian text needs it. The database CHECK repeats this list.
const FORBIDDEN_TEXT = /(?!\u200C)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]/u;

function oneOf<T extends string>(
  value: unknown,
  options: readonly T[],
  path: string,
  errors: FieldError[],
): T {
  if (typeof value === 'string' && (options as readonly string[]).includes(value))
    return value as T;
  errors.push({ path, code: 'type' });
  return options[0]!;
}

function integerIn(
  value: unknown,
  bounds: { min: number; max: number },
  path: string,
  errors: FieldError[],
): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    errors.push({ path, code: 'type' });
    return bounds.min;
  }
  if (value < bounds.min || value > bounds.max) errors.push({ path, code: 'range' });
  return value;
}

/** The welcome text as stored: trimmed, NFC, 1 to 200 characters, or null for the default. */
export function parseWelcomeText(value: unknown): Result<string | null, FieldError> {
  if (value === null) return ok(null);
  if (typeof value !== 'string') return err({ path: 'welcomeText', code: 'type' });
  const text = value.normalize('NFC').trim();
  if (text.length === 0) return ok(null);
  if (FORBIDDEN_TEXT.test(text)) return err({ path: 'welcomeText', code: 'format' });
  if (Array.from(text).length > BOUNDS.welcomeTextLength) {
    return err({ path: 'welcomeText', code: 'range' });
  }
  return ok(text);
}

/** Validates a full settings object (every field required, no other key). */
export function parseAssistantSettings(
  input: unknown,
): Result<AssistantSettings, readonly FieldError[]> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return err([{ path: '', code: 'type' }]);
  }
  const raw = input as Record<string, unknown>;
  const errors: FieldError[] = [];

  const enabled = raw.enabled;
  if (typeof enabled !== 'boolean') errors.push({ path: 'enabled', code: 'type' });
  const audience = oneOf(raw.audience, AUDIENCES, 'audience', errors);
  let audiencePercent: number | null = null;
  if (audience === 'percent') {
    audiencePercent = integerIn(
      raw.audiencePercent,
      BOUNDS.audiencePercent,
      'audiencePercent',
      errors,
    );
  } else if (raw.audiencePercent !== null) {
    // Only a percentage rollout has a percentage: anything else would be stored and ignored.
    errors.push({ path: 'audiencePercent', code: 'type' });
  }
  const scope = oneOf(raw.scope, SCOPES, 'scope', errors);
  if (UNAVAILABLE_OPTIONS.scope.includes(scope))
    errors.push({ path: 'scope', code: 'unavailable' });
  const users = oneOf(raw.users, USER_GROUPS, 'users', errors);
  const guestMessageLimit = integerIn(
    raw.guestMessageLimit,
    BOUNDS.guestMessageLimit,
    'guestMessageLimit',
    errors,
  );
  const customerMessageLimit = integerIn(
    raw.customerMessageLimit,
    BOUNDS.customerMessageLimit,
    'customerMessageLimit',
    errors,
  );
  const retention = oneOf(raw.retention, RETENTIONS, 'retention', errors);
  const replyLanguage = oneOf(raw.replyLanguage, REPLY_LANGUAGES, 'replyLanguage', errors);
  const supportHandoff = oneOf(raw.supportHandoff, SUPPORT_HANDOFFS, 'supportHandoff', errors);
  if (UNAVAILABLE_OPTIONS.supportHandoff.includes(supportHandoff)) {
    errors.push({ path: 'supportHandoff', code: 'unavailable' });
  }
  const basketProposals = raw.basketProposals;
  if (typeof basketProposals !== 'boolean') errors.push({ path: 'basketProposals', code: 'type' });
  // Absent reads as off: a panel that predates the switch still saves (Hassan, PR 2060).
  const dietBasket = raw.dietBasket === undefined ? false : raw.dietBasket;
  if (typeof dietBasket !== 'boolean') errors.push({ path: 'dietBasket', code: 'type' });
  const economicBasket = raw.economicBasket === undefined ? false : raw.economicBasket;
  if (typeof economicBasket !== 'boolean') errors.push({ path: 'economicBasket', code: 'type' });
  // Absent reads as off and the default limits, as for dietBasket: an older panel still saves.
  const listPhotos = raw.listPhotos === undefined ? false : raw.listPhotos;
  if (typeof listPhotos !== 'boolean') errors.push({ path: 'listPhotos', code: 'type' });
  const guestPhotoLimit = integerIn(
    raw.guestPhotoLimit ?? DEFAULT_ASSISTANT_SETTINGS.guestPhotoLimit,
    BOUNDS.guestPhotoLimit,
    'guestPhotoLimit',
    errors,
  );
  const customerPhotoLimit = integerIn(
    raw.customerPhotoLimit ?? DEFAULT_ASSISTANT_SETTINGS.customerPhotoLimit,
    BOUNDS.customerPhotoLimit,
    'customerPhotoLimit',
    errors,
  );
  const services = {} as Record<(typeof SERVICE_FIELDS)[number], boolean>;
  for (const field of SERVICE_FIELDS) {
    // Absent reads as off, like `dietBasket`: a panel that predates the switch still saves.
    const value = raw[field] === undefined ? false : raw[field];
    if (typeof value !== 'boolean') errors.push({ path: field, code: 'type' });
    services[field] = value === true;
  }
  const welcome = parseWelcomeText(raw.welcomeText);
  if (!welcome.ok) errors.push(welcome.error);

  if (errors.length > 0) return err(errors);
  return ok({
    enabled: enabled as boolean,
    audience,
    audiencePercent,
    scope,
    users,
    guestMessageLimit,
    customerMessageLimit,
    retention,
    replyLanguage,
    supportHandoff,
    basketProposals: basketProposals as boolean,
    dietBasket: dietBasket as boolean,
    economicBasket: economicBasket as boolean,
    listPhotos: listPhotos as boolean,
    guestPhotoLimit,
    customerPhotoLimit,
    ...services,
    welcomeText: welcome.ok ? welcome.value : null,
  });
}

export function sameSettings(a: AssistantSettings, b: AssistantSettings): boolean {
  return SETTING_FIELDS.every((field) => a[field] === b[field]);
}

/**
 * A visitor's stable rollout bucket, 0 to 99 (FNV-1a over the Market and the visitor key). Not a
 * security control: it only spreads a percentage rollout evenly and keeps one visitor in or out.
 */
export function rolloutBucket(marketId: string, visitorKey: string): number {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(`${marketId}:${visitorKey}`)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % 100;
}

/**
 * Whether the rollout shows the assistant to this storefront visitor. `internal` reaches only a
 * browser that carries a valid preview token (`preview`); the token puts a browser in whatever
 * the audience, but never past the kill switch. A percentage rollout needs a visitor key; without
 * one the visitor is left out.
 */
export function inRollout(
  settings: AssistantSettings,
  marketId: string,
  visitorKey: string | null,
  preview = false,
): boolean {
  if (!settings.enabled) return false;
  if (preview) return true;
  switch (settings.audience) {
    case 'all':
      return true;
    case 'internal':
      return false;
    case 'percent':
      return (
        visitorKey !== null &&
        settings.audiencePercent !== null &&
        rolloutBucket(marketId, visitorKey) < settings.audiencePercent
      );
  }
}
