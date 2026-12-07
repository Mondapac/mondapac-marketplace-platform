import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';

// The seller assistant's per-Market settings (seller assistant design section 13, the "Seller
// assistant" card under Settings › AI). Who may use it and how much each plan gives (messages a
// month, files, rows, features, the daily spend cap) are NOT here: they are the `assistant.seller`
// entitlement of the memberships module, set on the Membership plans page (owner decision Q4). The
// models, the capability switches and the gateway caps are the AI Gateway's. What stays here is the
// Market's own switch and the per-user and per-seller guard rails. Every default is the design's
// recommended value and the assistant ships off.

/** The features a Market may offer (the same names as the entitlement's; phase 4 is photo-pdf). */
export const SELLER_ASSISTANT_FEATURES = ['price-list', 'bulk-edit', 'today', 'photo-pdf'] as const;
export type SellerAssistantFeature = (typeof SELLER_ASSISTANT_FEATURES)[number];

/** How long a seller's conversation keeps its text: none, or 30 days (design section 13). */
export const SELLER_RETENTIONS = ['none', '30-days'] as const;
export type SellerRetention = (typeof SELLER_RETENTIONS)[number];

export interface SellerAssistantSettings {
  /** The Market's kill switch: off hides the assistant for every seller at once. */
  readonly enabled: boolean;
  /**
   * Messages one seller user may send in 10 minutes (the shared `assistant-message` counters'
   * window). The design's "60 an hour" is 10 in 10 minutes.
   */
  readonly userMessagesPer10Minutes: number;
  /** Price-list files one seller team may read in an hour (phase 1). */
  readonly sellerFilesPerHour: number;
  /** Unsaved change sets one seller may hold at once (phase 1). */
  readonly liveChangeSetsPerSeller: number;
  /** The most rows of one file or one change set (phase 1); a plan may allow fewer. */
  readonly maxRowsPerFile: number;
  /** The features the Market offers; a seller gets those of their plan that are also here. */
  readonly features: readonly SellerAssistantFeature[];
  readonly retention: SellerRetention;
}

export const SELLER_SETTING_FIELDS = [
  'enabled',
  'userMessagesPer10Minutes',
  'sellerFilesPerHour',
  'liveChangeSetsPerSeller',
  'maxRowsPerFile',
  'features',
  'retention',
] as const satisfies readonly (keyof SellerAssistantSettings)[];

/** Version 0: what is in force before an admin saves anything. */
export const DEFAULT_SELLER_ASSISTANT_SETTINGS: SellerAssistantSettings = Object.freeze({
  enabled: false,
  userMessagesPer10Minutes: 10,
  sellerFilesPerHour: 10,
  liveChangeSetsPerSeller: 20,
  maxRowsPerFile: 2000,
  features: Object.freeze(['price-list', 'bulk-edit', 'today'] as const),
  retention: '30-days',
});

export const SELLER_BOUNDS = Object.freeze({
  userMessagesPer10Minutes: { min: 1, max: 100 },
  sellerFilesPerHour: { min: 1, max: 100 },
  liveChangeSetsPerSeller: { min: 1, max: 100 },
  maxRowsPerFile: { min: 1, max: 2000 },
  /** The reason an admin gives for switching the assistant off, in characters. */
  offReason: { min: 1, max: 500 },
});

export interface SellerFieldError {
  readonly path: string;
  readonly code: 'type' | 'range' | 'format' | 'required';
}

function integerIn(
  value: unknown,
  bounds: { min: number; max: number },
  path: string,
  errors: SellerFieldError[],
): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    errors.push({ path, code: 'type' });
    return bounds.min;
  }
  if (value < bounds.min || value > bounds.max) errors.push({ path, code: 'range' });
  return value;
}

/**
 * Validates a full settings object (every field required, no other key is the controller's job).
 * The features are distinct and come back in registry order.
 */
export function parseSellerAssistantSettings(
  input: unknown,
): Result<SellerAssistantSettings, readonly SellerFieldError[]> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return err([{ path: '', code: 'type' }]);
  }
  const raw = input as Record<string, unknown>;
  const errors: SellerFieldError[] = [];
  if (typeof raw.enabled !== 'boolean') errors.push({ path: 'enabled', code: 'type' });
  const count = (field: keyof typeof SELLER_BOUNDS & keyof SellerAssistantSettings) =>
    integerIn(raw[field], SELLER_BOUNDS[field], field, errors);
  const userMessagesPer10Minutes = count('userMessagesPer10Minutes');
  const sellerFilesPerHour = count('sellerFilesPerHour');
  const liveChangeSetsPerSeller = count('liveChangeSetsPerSeller');
  const maxRowsPerFile = count('maxRowsPerFile');
  let features: SellerAssistantFeature[] = [];
  if (
    !Array.isArray(raw.features) ||
    raw.features.some(
      (feature) => !(SELLER_ASSISTANT_FEATURES as readonly unknown[]).includes(feature),
    ) ||
    new Set(raw.features).size !== raw.features.length
  ) {
    errors.push({ path: 'features', code: 'type' });
  } else {
    const chosen = new Set(raw.features as SellerAssistantFeature[]);
    features = SELLER_ASSISTANT_FEATURES.filter((feature) => chosen.has(feature));
  }
  const retention = raw.retention;
  if (!(SELLER_RETENTIONS as readonly unknown[]).includes(retention)) {
    errors.push({ path: 'retention', code: 'type' });
  }
  if (errors.length > 0) return err(errors);
  return ok({
    enabled: raw.enabled as boolean,
    userMessagesPer10Minutes,
    sellerFilesPerHour,
    liveChangeSetsPerSeller,
    maxRowsPerFile,
    features,
    retention: retention as SellerRetention,
  });
}

// Controls, invisible format characters and markup; U+200C stays allowed (Persian). The database
// CHECK repeats the length bounds.
const FORBIDDEN_TEXT = /(?!‌)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]/u;

/**
 * The reason an admin gives for switching the assistant off (design section 12: "switching the
 * assistant off needs a reason"): trimmed, NFC, 1 to 500 characters, no hidden characters. It is
 * stored on the settings row (insert-only history), never in the audit row (ADR-0009).
 */
export function parseOffReason(value: unknown): Result<string, SellerFieldError> {
  if (typeof value !== 'string') return err({ path: 'reason', code: 'required' });
  const text = value.normalize('NFC').trim();
  if (text.length === 0) return err({ path: 'reason', code: 'required' });
  if (FORBIDDEN_TEXT.test(text)) return err({ path: 'reason', code: 'format' });
  if (Array.from(text).length > SELLER_BOUNDS.offReason.max) {
    return err({ path: 'reason', code: 'range' });
  }
  return ok(text);
}

export function sameSellerSettings(
  a: SellerAssistantSettings,
  b: SellerAssistantSettings,
): boolean {
  return SELLER_SETTING_FIELDS.every((field) =>
    field === 'features'
      ? a.features.length === b.features.length &&
        a.features.every((feature, index) => b.features[index] === feature)
      : a[field] === b[field],
  );
}

/** Days a new seller conversation keeps its text: 0 or 30. */
export function sellerRetentionDays(retention: SellerRetention): number {
  return retention === 'none' ? 0 : 30;
}
