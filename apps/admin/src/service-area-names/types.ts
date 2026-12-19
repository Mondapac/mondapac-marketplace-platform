// Answers of the admin service area routes (apps/api sellers service-area-names.controller.ts,
// ADR-0041, and service-area-switches.controller.ts, ADR-0060 phase 2). The lists need
// `sellers.seller.view`; changing a name needs the edit key; a switch needs the protected manage
// key and a fresh two-step code.

export const AREAS_VIEW_PERMISSION = 'sellers.seller.view';
export const AREAS_EDIT_PERMISSION = 'sellers.service-area.edit';
export const AREAS_PATH = 'sellers/admin/service-areas';
export const AREA_NAMES_PATH = 'sellers/admin/service-areas/names';
/** Row action ids this panel knows; the server names the ones the caller may use on each row. */
export const ROW_ACTIONS = ['edit-names'] as const;
export type RowAction = (typeof ROW_ACTIONS)[number];

/** The longest name the API accepts. */
export const AREA_NAME_MAX = 120;

export interface AreaLanguageName {
  readonly name: string;
  readonly configuredName: string | null;
  readonly edited: boolean;
}

export interface AreaRow {
  readonly code: string;
  readonly region: string | null;
  readonly sellerOnboardingEnabled: boolean;
  readonly deliveryEnabled: boolean;
  readonly names: Readonly<Record<string, AreaLanguageName>>;
  /** Action ids the server allows this caller on this row; unknown ids are ignored. */
  readonly actions: readonly string[];
}

export interface AreaNames {
  readonly defaultLanguage: string;
  readonly languages: readonly string[];
  readonly areas: readonly AreaRow[];
}

export interface AreaNamesEdited {
  readonly area: AreaRow;
  readonly changed: number;
}

/** The switches of every area (ADR-0060 phase 2), read with the names. */
export const AREA_SWITCHES_PATH = 'sellers/admin/service-areas/switches';
/** The newest changes, of every area or of one (`?area=`). */
export const AREA_HISTORY_PATH = 'sellers/admin/service-areas/history';
/** One switch of one area. */
export const areaSwitchPath = (code: string) =>
  `sellers/admin/service-areas/${encodeURIComponent(code)}/switch`;

export type AreaSwitchName = 'sellerOnboarding' | 'delivery';

export interface AreaSwitchRow {
  readonly code: string;
  readonly region: string | null;
  readonly sellerOnboardingEnabled: boolean;
  readonly deliveryEnabled: boolean;
  /** Sent back as `expectedVersion`. */
  readonly version: number;
  readonly postcodes: readonly string[];
  readonly postcodeCount: number;
  readonly sellerCount: number;
}

export interface AreaSwitches {
  /** True when the admin holds `sellers.service-area.manage`: the switches can be used. */
  readonly canManage: boolean;
  readonly areas: readonly AreaSwitchRow[];
}

export interface AreaSwitched {
  readonly code: string;
  readonly sellerOnboardingEnabled: boolean;
  readonly deliveryEnabled: boolean;
  readonly version: number;
  readonly changed: boolean;
}

export interface AreaHistoryEntry {
  readonly code: string;
  readonly version: number;
  readonly change: string;
  readonly before: Readonly<Record<string, unknown>> | null;
  readonly after: Readonly<Record<string, unknown>>;
  readonly changedAt: string;
  readonly changedBy: string | null;
  readonly bySystem: boolean;
  readonly note: string | null;
}

/** The History answer, checked: null when it is not the expected shape. */
export function historyOf(body: unknown): readonly AreaHistoryEntry[] | null {
  if (typeof body !== 'object' || body === null) return null;
  const entries = (body as { entries?: unknown }).entries;
  if (!Array.isArray(entries)) return null;
  const out: AreaHistoryEntry[] = [];
  for (const raw of entries as unknown[]) {
    if (typeof raw !== 'object' || raw === null) return null;
    const row = raw as Record<string, unknown>;
    if (
      typeof row['code'] !== 'string' ||
      typeof row['version'] !== 'number' ||
      typeof row['change'] !== 'string' ||
      typeof row['changedAt'] !== 'string' ||
      typeof row['after'] !== 'object' ||
      row['after'] === null
    ) {
      return null;
    }
    out.push({
      code: row['code'],
      version: row['version'],
      change: row['change'],
      before:
        typeof row['before'] === 'object' && row['before'] !== null
          ? (row['before'] as Record<string, unknown>)
          : null,
      after: row['after'] as Record<string, unknown>,
      changedAt: row['changedAt'],
      changedBy: typeof row['changedBy'] === 'string' ? row['changedBy'] : null,
      bySystem: row['bySystem'] === true,
      note: typeof row['note'] === 'string' ? row['note'] : null,
    });
  }
  return out;
}

/** A postcode entry as the page shows it: a range with an en dash ("4000–4179"). */
export const entryLabel = (entry: string) => entry.replace('-', '\u2013');
