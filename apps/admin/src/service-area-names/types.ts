// Answers of the admin service area routes (apps/api sellers service-area-names.controller.ts,
// ADR-0041, and service-area-switches.controller.ts, ADR-0060 phase 2). The lists need
// `sellers.seller.view`; changing a name needs the edit key; a switch needs the protected manage
// key and a fresh two-step code.

export const AREAS_VIEW_PERMISSION = 'sellers.seller.view';
export const AREAS_EDIT_PERMISSION = 'sellers.service-area.edit';
/** Add, edit, archive and switch an area: the protected key (ADR-0060). */
export const AREAS_MANAGE_PERMISSION = 'sellers.service-area.manage';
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
  /** The regions an area may name in this Market (phase 3), for the Add area form. */
  readonly regions?: readonly string[];
  /** The city fleets an area may list (phase 5), for the Add area form. */
  readonly fleets?: readonly AreaFleetOption[];
}

/** A city fleet the area form offers (ADR-0060 phase 5). Australia Post is never one. */
export interface AreaFleetOption {
  readonly code: string;
  readonly name: string;
  /** False when the platform settings switch the fleet off: shown greyed, books nothing. */
  readonly enabled: boolean;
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

// Add, edit and archive an area (ADR-0060 phase 3, apps/api service-area-editor.controller.ts):
// the protected manage key and, for a save, a fresh two-step code.

/** A new area (POST) and the form's Check (POST, writes nothing). */
export const AREA_CHECK_PATH = 'sellers/admin/service-areas/check';
/** One area as the edit form loads it (GET). */
export const areaFormPath = (code: string) =>
  `sellers/admin/service-areas/${encodeURIComponent(code)}/form`;
/** One area saved (PUT). */
export const areaPath = (code: string) => `sellers/admin/service-areas/${encodeURIComponent(code)}`;
/** One area archived (POST). */
export const areaArchivePath = (code: string) =>
  `sellers/admin/service-areas/${encodeURIComponent(code)}/archive`;

/** The page of the Add area form, and of one area's Edit area form. */
export const NEW_AREA_HREF = '/settings/service-areas/new';
export const editAreaHref = (code: string) =>
  `/settings/service-areas/${encodeURIComponent(code)}/edit`;
export const AREAS_HREF = '/settings/service-areas';

/** The rules the API applies, checked here first so a mistake shows before Check or Save. */
export const AREA_CODE_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const AREA_FORM_NAME_MAX = 80;
export const AREA_ENTRIES_MAX = 200;
export const AREA_ENTRY_MAX = 25;

export interface AreaForm {
  readonly code: string;
  /** The English name (translations are edited under Edit names). */
  readonly name: string;
  readonly region: string | null;
  readonly postcodes: readonly string[];
  /** Sent back as `expectedVersion`. */
  readonly version: number;
  readonly sellerCount: number;
  /** The regions an area may name in this Market, in configuration order. */
  readonly regions: readonly string[];
  /** The city fleets that serve the area, by code (phase 5). */
  readonly fleets?: readonly string[];
  /** The city fleets the area may list, in order; none: the form shows no Fleets section. */
  readonly fleetOptions?: readonly AreaFleetOption[];
}

/** Why one postcode entry was refused: its form, the Market's pattern, the region, another area. */
export type AreaEntryProblemCode = 'invalid' | 'pattern' | 'region' | 'taken';

export interface AreaEntryProblem {
  readonly entry: string;
  readonly code: AreaEntryProblemCode;
  /** For `taken`: the code of the area that holds the postcode. */
  readonly area?: string;
}

/** A GeoJSON MultiPolygon in WGS 84 ([longitude, latitude]). */
export interface AreaMultiPolygon {
  readonly type: 'MultiPolygon';
  readonly coordinates: readonly (readonly (readonly (readonly [number, number])[])[])[];
}

export interface AreaOutlinePreview {
  readonly boundary: AreaMultiPolygon;
  readonly source: {
    readonly name: string;
    readonly licence: string;
    readonly attribution: string;
  };
  readonly postalAreas: number;
  readonly points: number;
  /** Over the map's cap: the area cannot be saved with these postcodes. */
  readonly tooLarge: boolean;
}

export interface AreaCheck {
  /** The valid entries as they will be stored (overlaps in the list merged). */
  readonly entries: readonly string[];
  readonly postcodeCount: number;
  readonly problems: readonly AreaEntryProblem[];
  readonly sellerCount: number;
  /** The new list drops a postcode the area holds now. */
  readonly shrinks: boolean;
  /** The save would move sellers: refused until sellers are moved automatically. */
  readonly movesSellers: boolean;
  readonly outline: AreaOutlinePreview | null;
}

export interface AreaSaved {
  readonly code: string;
  readonly version: number;
  readonly changed: boolean;
}

const PROBLEM_CODES: readonly string[] = ['invalid', 'pattern', 'region', 'taken'];

/** The refused entries of a `service-area.postcodes-refused` answer, or of a Check; [] otherwise. */
export function problemsOf(value: unknown): readonly AreaEntryProblem[] {
  if (!Array.isArray(value)) return [];
  const out: AreaEntryProblem[] = [];
  for (const raw of value as unknown[]) {
    if (typeof raw !== 'object' || raw === null) continue;
    const row = raw as Record<string, unknown>;
    const entry = row['entry'];
    const code = row['code'];
    if (typeof entry !== 'string' || typeof code !== 'string' || !PROBLEM_CODES.includes(code)) {
      continue;
    }
    const area = row['area'];
    out.push({
      entry,
      code: code as AreaEntryProblemCode,
      ...(typeof area === 'string' ? { area } : {}),
    });
  }
  return out;
}

/** The outline of a Check answer when it is a MultiPolygon of numbers; null otherwise. */
export function outlineOf(value: unknown): AreaOutlinePreview | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  const boundary = raw['boundary'] as Record<string, unknown> | null | undefined;
  if (typeof boundary !== 'object' || boundary === null || boundary['type'] !== 'MultiPolygon') {
    return null;
  }
  const coordinates = boundary['coordinates'];
  const isPoint = (point: unknown) =>
    Array.isArray(point) &&
    point.length >= 2 &&
    Number.isFinite(point[0]) &&
    Number.isFinite(point[1]);
  const valid =
    Array.isArray(coordinates) &&
    (coordinates as unknown[]).every(
      (polygon) =>
        Array.isArray(polygon) &&
        (polygon as unknown[]).every(
          (ring) => Array.isArray(ring) && (ring as unknown[]).every(isPoint),
        ),
    );
  const source = raw['source'] as Record<string, unknown> | null | undefined;
  if (!valid || typeof source !== 'object' || source === null) return null;
  const text = (key: string): string => {
    const value = source[key];
    return typeof value === 'string' ? value : '';
  };
  return {
    boundary: boundary as unknown as AreaMultiPolygon,
    source: { name: text('name'), licence: text('licence'), attribution: text('attribution') },
    postalAreas: typeof raw['postalAreas'] === 'number' ? raw['postalAreas'] : 0,
    points: typeof raw['points'] === 'number' ? raw['points'] : 0,
    tooLarge: raw['tooLarge'] === true,
  };
}

/**
 * The postcode box as entries: split on commas, semicolons, spaces and new lines, an en dash read
 * as a hyphen ("4000–4179" pasted from the list is "4000-4179").
 */
export function entriesOf(text: string): string[] {
  return text
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s*-\s*/g, '-')
    .split(/[\s,;]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
}
