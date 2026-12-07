// The entitlement keys of membership M1 and the shape of each value (membership plan section 9 row
// M1). Today one key: `assistant.seller`, the seller AI assistant (seller assistant design section
// 13, owner decision Q4 of 25 Nov 2026). The value is the same shape on a plan and on an override.
// Every value is checked here before it is stored; a stored value that no longer parses is read as
// "no entitlement" (fail closed).

export const ENTITLEMENT_KEYS = ['assistant.seller'] as const;
export type EntitlementKey = (typeof ENTITLEMENT_KEYS)[number];

export const isEntitlementKey = (value: unknown): value is EntitlementKey =>
  (ENTITLEMENT_KEYS as readonly unknown[]).includes(value);

/**
 * The assistant's features a plan may include (design section 13): price list to drafts (phase 1),
 * bulk edits (phase 2), the Today card (phase 3), photo and PDF price lists (phase 4).
 */
export const ASSISTANT_FEATURES = ['price-list', 'bulk-edit', 'today', 'photo-pdf'] as const;
export type AssistantFeature = (typeof ASSISTANT_FEATURES)[number];

/** The upper bounds the admin form refuses above (design section 12: at most 2,000 file rows). */
export const ASSISTANT_LIMITS = Object.freeze({
  messagesPerMonth: 100_000,
  filesPerMonth: 10_000,
  rowsPerFile: 2_000,
  /** 100 US dollars a day, in the gateway's unit (micro US dollars). */
  dailySpendCapMicroUsd: 100_000_000,
});

/**
 * `assistant.seller`: whether the seller's team may use the assistant and how much. The counts are
 * for the whole seller team per calendar month of the seller's zone; the spend cap is per day, in
 * the AI gateway's unit (micro US dollars), on top of the gateway's own Market caps.
 */
export interface AssistantSellerEntitlement {
  readonly enabled: boolean;
  readonly messagesPerMonth: number;
  readonly filesPerMonth: number;
  readonly rowsPerFile: number;
  readonly features: readonly AssistantFeature[];
  readonly dailySpendCapMicroUsd: number;
}

export interface ValueIssue {
  readonly path: string;
  readonly code: string;
}

const FIELDS = [
  'enabled',
  'messagesPerMonth',
  'filesPerMonth',
  'rowsPerFile',
  'features',
  'dailySpendCapMicroUsd',
] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Parses an `assistant.seller` value: a closed object with every field. Counts are whole numbers
 * from 0 to their limit; the features are distinct, in registry order. `path` is prefixed to each
 * issue (`value.` for a request body).
 */
export function parseAssistantSeller(
  raw: unknown,
  path = 'value',
): { ok: true; value: AssistantSellerEntitlement } | { ok: false; issues: ValueIssue[] } {
  if (!isRecord(raw)) return { ok: false, issues: [{ path, code: 'type' }] };
  const issues: ValueIssue[] = [];
  for (const key of Object.keys(raw).sort()) {
    if (!(FIELDS as readonly string[]).includes(key)) {
      issues.push({ path: `${path}.${key.slice(0, 64)}`, code: 'unknown-field' });
    }
  }
  if (typeof raw.enabled !== 'boolean') issues.push({ path: `${path}.enabled`, code: 'type' });
  const count = (field: keyof typeof ASSISTANT_LIMITS): number => {
    const value = raw[field];
    if (!Number.isSafeInteger(value)) {
      issues.push({ path: `${path}.${field}`, code: 'type' });
      return 0;
    }
    if ((value as number) < 0 || (value as number) > ASSISTANT_LIMITS[field]) {
      issues.push({ path: `${path}.${field}`, code: 'range' });
    }
    return value as number;
  };
  const messagesPerMonth = count('messagesPerMonth');
  const filesPerMonth = count('filesPerMonth');
  const rowsPerFile = count('rowsPerFile');
  const dailySpendCapMicroUsd = count('dailySpendCapMicroUsd');
  let features: AssistantFeature[] = [];
  if (!Array.isArray(raw.features)) {
    issues.push({ path: `${path}.features`, code: 'type' });
  } else if (
    raw.features.length > ASSISTANT_FEATURES.length ||
    raw.features.some((f) => !(ASSISTANT_FEATURES as readonly unknown[]).includes(f)) ||
    new Set(raw.features).size !== raw.features.length
  ) {
    issues.push({ path: `${path}.features`, code: 'value' });
  } else {
    features = ASSISTANT_FEATURES.filter((f) => (raw.features as unknown[]).includes(f));
  }
  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    value: {
      enabled: raw.enabled as boolean,
      messagesPerMonth,
      filesPerMonth,
      rowsPerFile,
      features,
      dailySpendCapMicroUsd,
    },
  };
}

/** Parses a value of `key`; today every key is `assistant.seller`. */
export function parseEntitlementValue(key: EntitlementKey, raw: unknown, path = 'value') {
  switch (key) {
    case 'assistant.seller':
      return parseAssistantSeller(raw, path);
  }
}
