import type { LastChangedValue } from '@mondapac/ui';
import type { ApiFailure } from '../api/client.ts';

// The Market's seller assistant settings (apps/api admin-seller-assistant-settings.controller.ts,
// seller assistant design section 13). The same permissions as the buyer assistant's settings;
// a change asks for the admin's two-step code, except one that only switches the assistant off,
// which needs a reason instead.

export const SELLER_ASSISTANT_SETTINGS_PATH = 'assistant/admin/seller-settings';
export const SELLER_ASSISTANT_HISTORY_PATH = 'assistant/admin/seller-settings/history';

export const SELLER_FEATURES = ['price-list', 'bulk-edit', 'today', 'photo-pdf'] as const;
export const SELLER_RETENTIONS = ['none', '30-days'] as const;
export type SellerFeature = (typeof SELLER_FEATURES)[number];
export type SellerRetention = (typeof SELLER_RETENTIONS)[number];

export interface SellerAssistantSettings {
  readonly enabled: boolean;
  readonly userMessagesPer10Minutes: number;
  readonly sellerFilesPerHour: number;
  readonly liveChangeSetsPerSeller: number;
  readonly maxRowsPerFile: number;
  readonly features: readonly SellerFeature[];
  readonly retention: SellerRetention;
}

export interface SellerAssistantSettingsAnswer {
  /** 0 while the built-in defaults are in force. */
  readonly version: number;
  readonly settings: SellerAssistantSettings;
  readonly lastChanged: LastChangedValue | null;
}

/** The API's bounds (apps/api seller-assistant-settings.ts SELLER_BOUNDS). */
export const SELLER_BOUNDS = {
  userMessagesPer10Minutes: { min: 1, max: 100 },
  sellerFilesPerHour: { min: 1, max: 100 },
  liveChangeSetsPerSeller: { min: 1, max: 100 },
  maxRowsPerFile: { min: 1, max: 2000 },
  reason: { min: 1, max: 500 },
} as const;

export const NUMBER_KEYS = [
  'userMessagesPer10Minutes',
  'sellerFilesPerHour',
  'liveChangeSetsPerSeller',
  'maxRowsPerFile',
] as const;
export type NumberKey = (typeof NUMBER_KEYS)[number];
export type SellerFieldKey = NumberKey | 'reason';

/** The form: numbers as typed text, the reason only for a change that switches it off. */
export interface SellerAssistantForm {
  readonly enabled: boolean;
  readonly userMessagesPer10Minutes: string;
  readonly sellerFilesPerHour: string;
  readonly liveChangeSetsPerSeller: string;
  readonly maxRowsPerFile: string;
  readonly features: readonly SellerFeature[];
  readonly retention: SellerRetention;
  readonly reason: string;
}

export function sellerFormOf(settings: SellerAssistantSettings): SellerAssistantForm {
  return {
    enabled: settings.enabled,
    userMessagesPer10Minutes: String(settings.userMessagesPer10Minutes),
    sellerFilesPerHour: String(settings.sellerFilesPerHour),
    liveChangeSetsPerSeller: String(settings.liveChangeSetsPerSeller),
    maxRowsPerFile: String(settings.maxRowsPerFile),
    features: SELLER_FEATURES.filter((feature) => settings.features.includes(feature)),
    retention: settings.retention,
    reason: '',
  };
}

/** Whether the draft switches the saved assistant off (then a reason is asked for). */
export const switchesOff = (saved: SellerAssistantSettings, form: SellerAssistantForm): boolean =>
  saved.enabled && !form.enabled;

const whole = (text: string, bounds: { min: number; max: number }): number | null => {
  const trimmed = text.trim();
  if (!/^\d{1,6}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= bounds.min && value <= bounds.max ? value : null;
};

export type SellerCheck =
  | {
      readonly ok: true;
      readonly settings: SellerAssistantSettings;
      readonly reason: string | null;
    }
  | { readonly ok: false; readonly invalid: readonly SellerFieldKey[] };

/** The PUT body's settings and reason from the form, or the fields to fix. */
export function sellerSettingsOf(
  saved: SellerAssistantSettings,
  form: SellerAssistantForm,
): SellerCheck {
  const invalid: SellerFieldKey[] = [];
  const numbers = {} as Record<NumberKey, number>;
  for (const key of NUMBER_KEYS) {
    const value = whole(form[key], SELLER_BOUNDS[key]);
    if (value === null) invalid.push(key);
    else numbers[key] = value;
  }
  let reason: string | null = null;
  if (switchesOff(saved, form)) {
    reason = form.reason.trim();
    if (reason.length < SELLER_BOUNDS.reason.min || [...reason].length > SELLER_BOUNDS.reason.max) {
      invalid.push('reason');
    }
  }
  if (invalid.length > 0) return { ok: false, invalid };
  return {
    ok: true,
    settings: {
      enabled: form.enabled,
      ...numbers,
      features: form.features,
      retention: form.retention,
    },
    reason,
  };
}

/** The fields a `validation.failed` answer names, among those the form shows. */
export function sellerRefusedFields(failure: ApiFailure): readonly SellerFieldKey[] {
  const known: readonly string[] = [...NUMBER_KEYS, 'reason'];
  return (failure.details?.fields ?? [])
    .map((field) => field.path)
    .filter((path): path is SellerFieldKey => known.includes(path));
}

/** The banner of a refused save, by code. */
export function sellerProblemOf(failure: ApiFailure): string {
  if (failure.code === 'validation.failed') return 'fix';
  if (failure.code === 'access.denied') return 'denied';
  return failure.status === 503 || failure.status === 0 ? 'unavailable' : 'unknown';
}
