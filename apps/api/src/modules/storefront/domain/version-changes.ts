import type { Layout } from './layout';
import type { Placements } from './placements';

// What changed between two versions of a page (page editor PR 4.2): the lines of the Versions
// tab's Timeline and Changes views. Pure and language-free: a line carries a kind, where and the
// names of the settings that differ, never a value, so the admin panel words it. Section lines
// exist only when both versions hold a stored layout (an implied layout has no sections to count).

export const CHANGE_KINDS = [
  'section-added',
  'section-removed',
  'section-changed',
  'module-added',
  'module-removed',
  'module-changed',
  'module-switched',
  'module-moved',
  'settings-changed',
] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

export interface VersionChangeLine {
  readonly kind: ChangeKind;
  readonly slot: string | null;
  /** The module key of a module line. */
  readonly module: string | null;
  /** A section's title, when it has one. */
  readonly name: string | null;
  /** The names of the settings that differ (module, section or page settings). */
  readonly fields: readonly string[];
}

export interface VersionChangeCounts {
  readonly sectionsAdded: number;
  readonly sectionsRemoved: number;
  readonly sectionsChanged: number;
  readonly modulesAdded: number;
  readonly modulesRemoved: number;
  readonly modulesChanged: number;
  readonly modulesSwitched: number;
  readonly modulesMoved: number;
  readonly settingsChanged: number;
}

export interface VersionChanges {
  readonly counts: VersionChangeCounts;
  /** The first {@link MAX_CHANGE_LINES} lines, in the order they are counted. */
  readonly lines: readonly VersionChangeLine[];
  /** All lines, also those past the cap. */
  readonly total: number;
}

export const MAX_CHANGE_LINES = 100;
const MAX_FIELDS = 12;

export interface VersionContent {
  readonly placements: Placements;
  readonly layout: Layout | null;
}

interface Entry {
  readonly slot: string;
  readonly module: string;
  readonly enabled: boolean;
  readonly config: unknown;
  readonly index: number;
  /** `sectionId:column` when the version has a layout. */
  readonly home: string | null;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const isEmpty = (value: unknown): boolean =>
  value === null ||
  value === undefined ||
  value === '' ||
  (typeof value === 'object' && Object.keys(value).length === 0);

const differingKeys = (a: unknown, b: unknown): string[] => {
  const left = (a ?? {}) as Record<string, unknown>;
  const right = (b ?? {}) as Record<string, unknown>;
  return (
    [...new Set([...Object.keys(left), ...Object.keys(right)])]
      // An empty value against none is no difference (stored settings name every field).
      .filter((key) => !same(left[key], right[key]) && !(isEmpty(left[key]) && isEmpty(right[key])))
      .sort()
      .slice(0, MAX_FIELDS)
  );
};

function entriesOf(content: VersionContent): Map<string, Entry> {
  const homes = new Map<string, string>();
  if (content.layout !== null) {
    for (const sections of Object.values(content.layout)) {
      for (const section of sections) {
        section.columns.forEach((column, columnIndex) => {
          for (const id of column.modules) homes.set(id, `${section.id}:${columnIndex}`);
        });
      }
    }
  }
  const entries = new Map<string, Entry>();
  for (const [slot, list] of Object.entries(content.placements)) {
    list.forEach((placement, index) => {
      entries.set(placement.id, {
        slot,
        module: placement.module,
        enabled: placement.enabled,
        config: placement.config,
        index,
        home: homes.get(placement.id) ?? null,
      });
    });
  }
  return entries;
}

/** The ids of `order` that are not on a longest increasing run: the ones that moved. */
function outOfOrder(order: readonly number[]): Set<number> {
  const n = order.length;
  const length = new Array<number>(n).fill(1);
  const from = new Array<number>(n).fill(-1);
  let best = 0;
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < i; j += 1) {
      if (order[j]! < order[i]! && length[j]! + 1 > length[i]!) {
        length[i] = length[j]! + 1;
        from[i] = j;
      }
    }
    if (n > 0 && length[i]! > length[best]!) best = i;
  }
  const kept = new Set<number>();
  for (let at = n > 0 ? best : -1; at >= 0; at = from[at]!) kept.add(at);
  return new Set([...order.keys()].filter((i) => !kept.has(i)));
}

const SECTION_SETTINGS = [
  'preset',
  'width',
  'background',
  'spacing',
  'title',
  'seeAll',
  'showOn',
  'onPhones',
  'shown',
] as const;

/**
 * The changes `next` makes to `previous` (null: there is none, every module and section is new).
 * `previousSettings` and `nextSettings` are the pending page settings each version carries (null:
 * the version leaves the page's settings alone).
 */
export function diffVersions(
  previous: VersionContent | null,
  next: VersionContent,
  previousSettings: unknown,
  nextSettings: unknown,
): VersionChanges {
  const lines: VersionChangeLine[] = [];
  const before = previous === null ? new Map<string, Entry>() : entriesOf(previous);
  const after = entriesOf(next);
  const counts = {
    sectionsAdded: 0,
    sectionsRemoved: 0,
    sectionsChanged: 0,
    modulesAdded: 0,
    modulesRemoved: 0,
    modulesChanged: 0,
    modulesSwitched: 0,
    modulesMoved: 0,
    settingsChanged: 0,
  };
  const push = (line: VersionChangeLine) => lines.push(line);

  if (previous !== null && previous.layout !== null && next.layout !== null) {
    const oldSections = new Map(
      Object.entries(previous.layout).flatMap(([slot, list]) =>
        list.map((section) => [section.id, { slot, section }] as const),
      ),
    );
    const newSections = new Map(
      Object.entries(next.layout).flatMap(([slot, list]) =>
        list.map((section) => [section.id, { slot, section }] as const),
      ),
    );
    for (const [id, { slot, section }] of newSections) {
      const old = oldSections.get(id);
      if (old === undefined) {
        counts.sectionsAdded += 1;
        push({ kind: 'section-added', slot, module: null, name: section.title, fields: [] });
        continue;
      }
      const fields = SECTION_SETTINGS.filter((key) => !same(old.section[key], section[key])).slice(
        0,
        MAX_FIELDS,
      );
      if (fields.length > 0) {
        counts.sectionsChanged += 1;
        push({ kind: 'section-changed', slot, module: null, name: section.title, fields });
      }
    }
    for (const [id, { slot, section }] of oldSections) {
      if (newSections.has(id)) continue;
      counts.sectionsRemoved += 1;
      push({ kind: 'section-removed', slot, module: null, name: section.title, fields: [] });
    }
  }

  const moved = new Set<string>();
  const slots = new Set([...before.values(), ...after.values()].map((entry) => entry.slot));
  for (const slot of slots) {
    // Modules that stayed in this slot (and in the same section column): the ones off the longest
    // run in their old order moved; the rest only made room.
    const staying = [...after.entries()]
      .filter(([id, entry]) => {
        const old = before.get(id);
        return old !== undefined && old.slot === slot && entry.slot === slot;
      })
      .sort((a, b) => a[1].index - b[1].index);
    const order = staying.map(([id]) => before.get(id)!.index);
    for (const at of outOfOrder(order)) moved.add(staying[at]![0]);
  }

  for (const [id, entry] of after) {
    const old = before.get(id);
    if (old === undefined) {
      counts.modulesAdded += 1;
      push({
        kind: 'module-added',
        slot: entry.slot,
        module: entry.module,
        name: null,
        fields: [],
      });
      continue;
    }
    const fields = differingKeys(old.config, entry.config);
    if (fields.length > 0) {
      counts.modulesChanged += 1;
      push({ kind: 'module-changed', slot: entry.slot, module: entry.module, name: null, fields });
    }
    if (old.enabled !== entry.enabled) {
      counts.modulesSwitched += 1;
      push({
        kind: 'module-switched',
        slot: entry.slot,
        module: entry.module,
        name: null,
        fields: [],
      });
    }
    const relocated =
      old.slot !== entry.slot ||
      (old.home !== null && entry.home !== null && old.home !== entry.home);
    if (relocated || moved.has(id)) {
      counts.modulesMoved += 1;
      push({
        kind: 'module-moved',
        slot: entry.slot,
        module: entry.module,
        name: null,
        fields: [],
      });
    }
  }
  for (const [id, entry] of before) {
    if (after.has(id)) continue;
    counts.modulesRemoved += 1;
    push({
      kind: 'module-removed',
      slot: entry.slot,
      module: entry.module,
      name: null,
      fields: [],
    });
  }

  if (nextSettings !== null && nextSettings !== undefined) {
    const fields = differingKeys(previousSettings, nextSettings);
    if (fields.length > 0) {
      counts.settingsChanged = fields.length;
      push({ kind: 'settings-changed', slot: null, module: null, name: null, fields });
    }
  }

  return { counts, lines: lines.slice(0, MAX_CHANGE_LINES), total: lines.length };
}
