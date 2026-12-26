// The state of the feature set editor (attributes package A4, screen 01) and what it can do to
// it, as pure functions: the editor component only calls these and renders. The API checks every
// rule again; these keep the screen from offering what would be refused.

import { textIn, type FeatureSetDetail, type Localized, type RequirementLevel } from './types.ts';

export const CORE_GROUP = 'core';
/** The core group's members are fixed by the API; the brand is always Required. */
export const CORE_REQUIRED: readonly string[] = ['brand'];

/** The requirement of this attribute cannot change: the core group's brand. */
export function isLevelLocked(group: EditorGroup, entry: EditorEntry): boolean {
  return group.groupCode === CORE_GROUP && CORE_REQUIRED.includes(entry.code);
}

/**
 * The core group of a new set, as the API asks for it (`FEATURE_SET_CORE_ATTRIBUTES`): exactly
 * these members, each with the level it starts at.
 */
export const CORE_ATTRIBUTES: readonly {
  readonly code: string;
  readonly level: RequirementLevel;
}[] = [
  { code: 'brand', level: 'required' },
  { code: 'country-of-origin', level: 'recommended' },
  { code: 'manufacturer', level: 'optional' },
];

export interface EditorEntry {
  readonly code: string;
  /** For display only: never sent. Needed to read the attribute's choices in the preview. */
  readonly attributeId?: string | null;
  readonly level: RequirementLevel;
  /** For display only: never sent. */
  readonly names: Localized | null;
  readonly dataType: string | null;
  readonly isVariantOption: boolean;
  readonly material: boolean;
}

export interface EditorGroup {
  readonly groupCode: string;
  readonly names: Localized;
  readonly entries: readonly EditorEntry[];
}

export interface EditorState {
  readonly names: Localized;
  readonly groups: readonly EditorGroup[];
}

export interface EditRequest {
  readonly version: number;
  readonly names: Localized;
  readonly groups: readonly {
    readonly groupCode: string;
    readonly names: Localized;
    readonly attributes: readonly { readonly code: string; readonly level: RequirementLevel }[];
  }[];
}

export function fromDetail(detail: FeatureSetDetail): EditorState {
  return {
    names: { ...(detail.names ?? {}) },
    groups: detail.groups.map((group) => ({
      groupCode: group.groupCode,
      names: { ...(group.names ?? {}) },
      entries: group.attributes.map((entry) => ({
        code: entry.code,
        attributeId: entry.attributeId,
        level: entry.level ?? (entry.required ? 'required' : 'optional'),
        names: entry.names,
        dataType: entry.dataType,
        isVariantOption: entry.isVariantOption,
        material: entry.material === true,
      })),
    })),
  };
}

/** A name map without the languages left empty (the API wants a name or no key). */
function filled(names: Localized): Localized {
  return Object.fromEntries(
    Object.entries(names)
      .map(([locale, name]) => [locale, name.trim()] as const)
      .filter(([, name]) => name !== ''),
  );
}

export function toRequest(state: EditorState, version: number): EditRequest {
  return {
    version,
    names: filled(state.names),
    groups: state.groups.map((group) => ({
      groupCode: group.groupCode,
      names: filled(group.names),
      attributes: group.entries.map(({ code, level }) => ({ code, level })),
    })),
  };
}

/** The groups of a new set, and what became of the copied set's. */
export interface NewSetGroups {
  readonly groups: EditRequest['groups'];
  /** How many groups and attributes come from the copied set. */
  readonly copied: { readonly groups: number; readonly attributes: number };
  /** How many core attributes the copied set does not hold, so the new one has more. */
  readonly coreAdded: number;
  /** The names of the copied set's attributes that are not in the new one. */
  readonly leftOut: readonly string[];
}

/**
 * The groups of a new set: the core group alone, or the groups, order and levels of the set it is
 * copied from. The core group is always the one the API asks for, with the copied levels. An
 * attribute that is no longer active cannot join a new set, so it is left out and named. A group
 * with no name in the default language (an older set) is named by its code.
 */
export function newSetGroups(
  source: FeatureSetDetail | null,
  defaultLocale: string,
  coreName: string,
  pageLocale: string,
): NewSetGroups {
  const copied = source === null ? [] : fromDetail(source).groups;
  const status = new Map(
    (source?.groups ?? []).flatMap((group) =>
      group.attributes.map((entry) => [entry.code, entry.status] as const),
    ),
  );
  const levels = new Map(
    copied.flatMap((group) => group.entries.map((entry) => [entry.code, entry.level] as const)),
  );
  const coreCodes = new Set(CORE_ATTRIBUTES.map((entry) => entry.code));
  const oldCore = copied.find(isCore);
  const leftOut: string[] = [];
  const named = (names: Localized, fallback: string): Localized => ({
    [defaultLocale]: fallback,
    ...filled(names),
  });
  const rest = copied.flatMap((group) => {
    const attributes = group.entries.flatMap(({ code, level, names }) => {
      if (coreCodes.has(code)) return [];
      // The core group takes nothing beyond its fixed members.
      if (status.get(code) !== 'active' || isCore(group)) {
        leftOut.push(textIn(names, pageLocale, code));
        return [];
      }
      return [{ code, level }];
    });
    return isCore(group)
      ? []
      : [{ groupCode: group.groupCode, names: named(group.names, group.groupCode), attributes }];
  });
  const coreAdded = CORE_ATTRIBUTES.filter(({ code }) => !levels.has(code)).length;
  return {
    copied: {
      groups: rest.length + (oldCore === undefined ? 0 : 1),
      attributes:
        CORE_ATTRIBUTES.length -
        coreAdded +
        rest.reduce((count, group) => count + group.attributes.length, 0),
    },
    coreAdded,
    groups: [
      {
        groupCode: CORE_GROUP,
        names: named(oldCore?.names ?? {}, coreName),
        attributes: CORE_ATTRIBUTES.map(({ code, level }) => ({
          code,
          level: CORE_REQUIRED.includes(code) ? 'required' : (levels.get(code) ?? level),
        })),
      },
      ...rest,
    ],
    leftOut,
  };
}

export function isDirty(before: EditorState, after: EditorState): boolean {
  return JSON.stringify(before) !== JSON.stringify(after);
}

/** `list` with the item at `index` moved by `by` places; unchanged when that falls outside. */
export function moved<T>(list: readonly T[], index: number, by: -1 | 1): readonly T[] {
  const target = index + by;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item as T);
  return next;
}

/** The core group stays first and cannot be moved, renamed away or emptied by the editor. */
export function isCore(group: EditorGroup): boolean {
  return group.groupCode === CORE_GROUP;
}

export function moveGroup(state: EditorState, index: number, by: -1 | 1): EditorState {
  const group = state.groups[index];
  const other = state.groups[index + by];
  if (group === undefined || other === undefined || isCore(group) || isCore(other)) return state;
  return { ...state, groups: moved(state.groups, index, by) };
}

export function removeGroup(state: EditorState, index: number): EditorState {
  const group = state.groups[index];
  if (group === undefined || isCore(group)) return state;
  return { ...state, groups: state.groups.filter((_, i) => i !== index) };
}

export function addGroup(state: EditorState, groupCode: string, names: Localized): EditorState {
  if (state.groups.some((group) => group.groupCode === groupCode)) return state;
  return { ...state, groups: [...state.groups, { groupCode, names, entries: [] }] };
}

export function renameGroup(state: EditorState, index: number, names: Localized): EditorState {
  return withGroup(state, index, (group) => ({ ...group, names }));
}

function inCore(state: EditorState, groupIndex: number): boolean {
  const group = state.groups[groupIndex];
  return group !== undefined && isCore(group);
}

function withGroup(
  state: EditorState,
  index: number,
  change: (group: EditorGroup) => EditorGroup,
): EditorState {
  const group = state.groups[index];
  if (group === undefined) return state;
  return { ...state, groups: state.groups.map((g, i) => (i === index ? change(g) : g)) };
}

export function moveEntry(
  state: EditorState,
  groupIndex: number,
  entryIndex: number,
  by: -1 | 1,
): EditorState {
  if (inCore(state, groupIndex)) return state;
  return withGroup(state, groupIndex, (group) => ({
    ...group,
    entries: moved(group.entries, entryIndex, by),
  }));
}

/** The entry moved to the first or last place of its group. */
export function moveEntryToEdge(
  state: EditorState,
  groupIndex: number,
  entryIndex: number,
  edge: 'top' | 'bottom',
): EditorState {
  if (state.groups[groupIndex]?.entries[entryIndex] === undefined || inCore(state, groupIndex))
    return state;
  return withGroup(state, groupIndex, (group) => {
    const entry = group.entries[entryIndex] as EditorEntry;
    const rest = group.entries.filter((_, i) => i !== entryIndex);
    return { ...group, entries: edge === 'top' ? [entry, ...rest] : [...rest, entry] };
  });
}

/** The entry moved to the end of another group. */
export function moveEntryToGroup(
  state: EditorState,
  groupIndex: number,
  entryIndex: number,
  targetIndex: number,
): EditorState {
  const entry = state.groups[groupIndex]?.entries[entryIndex];
  const from = state.groups[groupIndex];
  const to = state.groups[targetIndex];
  // The core group's members are fixed: nothing leaves it and nothing joins it.
  if (
    entry === undefined ||
    from === undefined ||
    to === undefined ||
    groupIndex === targetIndex ||
    isCore(from) ||
    isCore(to)
  )
    return state;
  return {
    ...state,
    groups: state.groups.map((group, i) => {
      if (i === groupIndex)
        return { ...group, entries: group.entries.filter((_, n) => n !== entryIndex) };
      if (i === targetIndex) return { ...group, entries: [...group.entries, entry] };
      return group;
    }),
  };
}

/**
 * The entry dropped at `toIndex` of group `toGroup` (the index it has once the entry has left its
 * old place), within a group or across groups. Nothing moves into, out of or inside the core group.
 */
export function moveEntryTo(
  state: EditorState,
  fromGroup: number,
  fromIndex: number,
  toGroup: number,
  toIndex: number,
): EditorState {
  const from = state.groups[fromGroup];
  const to = state.groups[toGroup];
  const entry = from?.entries[fromIndex];
  if (from === undefined || to === undefined || entry === undefined || isCore(from) || isCore(to))
    return state;
  const without = from.entries.filter((_, i) => i !== fromIndex);
  const target = fromGroup === toGroup ? without : to.entries;
  const at = Math.max(0, Math.min(toIndex, target.length));
  const inserted = [...target.slice(0, at), entry, ...target.slice(at)];
  if (fromGroup === toGroup && inserted.every((e, i) => e === from.entries[i])) return state;
  return {
    ...state,
    groups: state.groups.map((group, i) => {
      if (i === toGroup) return { ...group, entries: inserted };
      if (i === fromGroup) return { ...group, entries: without };
      return group;
    }),
  };
}

/** The group dropped at the place of another; the core group stays first and fixed. */
export function moveGroupTo(state: EditorState, from: number, to: number): EditorState {
  const group = state.groups[from];
  const other = state.groups[to];
  if (group === undefined || other === undefined || from === to || isCore(group) || isCore(other))
    return state;
  const next = [...state.groups];
  next.splice(from, 1);
  next.splice(to, 0, group);
  return { ...state, groups: next };
}

export function removeEntry(
  state: EditorState,
  groupIndex: number,
  entryIndex: number,
): EditorState {
  if (inCore(state, groupIndex)) return state;
  return withGroup(state, groupIndex, (group) => ({
    ...group,
    entries: group.entries.filter((_, i) => i !== entryIndex),
  }));
}

export function setLevel(
  state: EditorState,
  groupIndex: number,
  entryIndex: number,
  level: RequirementLevel,
): EditorState {
  return withGroup(state, groupIndex, (group) => ({
    ...group,
    entries: group.entries.map((entry, i) =>
      i === entryIndex && !isLevelLocked(group, entry) ? { ...entry, level } : entry,
    ),
  }));
}

/** Adds an attribute at the end of a group unless the set already holds it in any group. */
export function addEntry(state: EditorState, groupIndex: number, entry: EditorEntry): EditorState {
  if (codesOf(state).has(entry.code) || inCore(state, groupIndex)) return state;
  return withGroup(state, groupIndex, (group) => ({
    ...group,
    entries: [...group.entries, entry],
  }));
}

export function codesOf(state: EditorState): ReadonlySet<string> {
  return new Set(state.groups.flatMap((group) => group.entries.map((entry) => entry.code)));
}

export function variantCount(state: EditorState): number {
  return state.groups.flatMap((group) => group.entries).filter((entry) => entry.isVariantOption)
    .length;
}

/**
 * The attributes that become required with this edit: added as required, or raised to it. Live
 * products stay on sale and are asked for them at their next submit (decision ت۷), which is what
 * the impact callout says.
 */
export function tightened(before: EditorState, after: EditorState): readonly string[] {
  const was = new Map(
    before.groups.flatMap((group) =>
      group.entries.map((entry) => [entry.code, entry.level] as const),
    ),
  );
  return after.groups
    .flatMap((group) => group.entries)
    .filter((entry) => entry.level === 'required' && was.get(entry.code) !== 'required')
    .map((entry) => entry.code);
}

/** The material attributes taken out: a removal that needs the two-person request. */
export function removedMaterial(before: EditorState, after: EditorState): readonly string[] {
  const kept = codesOf(after);
  return before.groups
    .flatMap((group) => group.entries)
    .filter((entry) => entry.material && !kept.has(entry.code))
    .map((entry) => entry.code);
}
