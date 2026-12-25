// Answers and keys of the Market's Buyer sign-in routes (apps/api settings module): which sign-in
// providers the buyer site offers. The page follows what the API answers.

export const SIGN_IN_METHODS_VIEW_PERMISSION = 'settings.sign-in-methods.view';
export const SIGN_IN_METHODS_MANAGE_PERMISSION = 'settings.sign-in-methods.manage';

export const SIGN_IN_METHODS_PATH = 'settings/admin/sign-in-methods';
export const BUYER_SIGN_IN_HREF = '/settings/buyer-sign-in';

/** The providers this page has texts for, in page order; another one in an answer is left out. */
export const SIGN_IN_METHODS = ['google', 'facebook'] as const;
export type SignInMethod = (typeof SIGN_IN_METHODS)[number];

export interface SignInMethodRow {
  readonly method: SignInMethod;
  /** The setting that switches it. */
  readonly code: string;
  readonly on: boolean;
  /** 0 while the default is in force, then 1, 2, ... per change. */
  readonly version: number;
  /** Whether the server is set up for it (keys, return address); null when it cannot be told. */
  readonly ready: boolean | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** The settings of an answer by code, or null when one row is not readable. */
export function savedSettingsOf(
  value: unknown,
): ReadonlyMap<string, { readonly on: boolean; readonly version: number }> | null {
  if (!isRecord(value) || !Array.isArray(value['settings'])) return null;
  const rows = new Map<string, { on: boolean; version: number }>();
  for (const row of value['settings'] as unknown[]) {
    if (
      !isRecord(row) ||
      typeof row['code'] !== 'string' ||
      (row['value'] !== 'on' && row['value'] !== 'off') ||
      !Number.isInteger(row['version'])
    ) {
      return null;
    }
    rows.set(row['code'], { on: row['value'] === 'on', version: row['version'] as number });
  }
  return rows;
}

/** The page's rows from an answer; null when it is not readable or a method has no switch. */
export function signInMethodsOf(value: unknown): readonly SignInMethodRow[] | null {
  const settings = savedSettingsOf(value);
  if (settings === null || !isRecord(value) || !Array.isArray(value['methods'])) return null;
  const methods = value['methods'] as unknown[];
  const rows: SignInMethodRow[] = [];
  for (const method of SIGN_IN_METHODS) {
    const found = methods.find((row) => isRecord(row) && row['method'] === method);
    if (!isRecord(found) || typeof found['code'] !== 'string') return null;
    const saved = settings.get(found['code']);
    if (saved === undefined) return null;
    const ready = found['ready'];
    rows.push({
      method,
      code: found['code'],
      ...saved,
      ready: typeof ready === 'boolean' ? ready : null,
    });
  }
  return rows;
}
