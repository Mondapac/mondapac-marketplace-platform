import { at, isRecord, problem, type Problems } from './fields';
import { isModuleKey, parseModuleConfig, type ModuleConfig, type ModuleKey } from './modules';
import { planPublishProblems } from './plan-modules';
import { MAX_SHOWCASES_PER_PAGE } from './showcases';
import {
  MAX_MODULES_PER_SLOT,
  type DefaultPlacement,
  type LinkedType,
  type SlotDefinition,
  type TemplateDefinition,
} from './templates';

// The content of one page version: for each `modules` slot of its template, the ordered list of
// module placements. Every change goes through these functions, so a stored version only ever
// holds modules its slot allows, with checked settings, within the slot's maximum. The minimum is
// checked when a version is published, so a draft may be half-built.

export interface Placement {
  readonly id: string;
  readonly module: ModuleKey;
  /** A placement switched off stays in the draft but is never served. */
  readonly enabled: boolean;
  readonly config: ModuleConfig;
  /**
   * Raised by every change of this module's settings or switch (page editor PR 2.1). An edit that
   * names an older revision is refused, never written over another admin's change. Adding,
   * removing and moving raise the version's layout revision instead.
   */
  readonly revision: number;
}

/** Most modules one page may hold, all slots together (page editor design v5, section 3). */
export const MAX_MODULES_PER_PAGE = 40;

/** Most `slider` modules one page may hold, switched on or off (slider design v5). */
export const MAX_SLIDERS_PER_PAGE = 6;

export type Placements = Readonly<Record<string, readonly Placement[]>>;

export type PlacementFailure =
  | { readonly code: 'storefront.slot-not-found' }
  | { readonly code: 'storefront.placement-not-found' }
  /** The slot already holds its maximum number of modules. */
  | { readonly code: 'storefront.slot-full' }
  /** The page already holds {@link MAX_SHOWCASES_PER_PAGE} showcases. */
  | { readonly code: 'storefront.page-showcases-full' }
  /** The page already holds `MAX_SLIDERS_PER_PAGE` sliders. */
  | { readonly code: 'storefront.page-sliders-full' }
  /** The page already holds {@link MAX_MODULES_PER_PAGE} modules. */
  | { readonly code: 'storefront.page-modules-full' }
  /** The module changed since the revision the editor saw. */
  | { readonly code: 'storefront.module-changed' }
  | { readonly code: 'validation.failed'; readonly fields: Problems };

type Change =
  | { readonly ok: true; readonly value: Placements }
  | { readonly ok: false; readonly error: PlacementFailure };

const done = (value: Placements): Change => ({ ok: true, value: Object.freeze(value) });
const failed = (error: PlacementFailure): Change => ({ ok: false, error });
const invalid = (fields: Problems): Change => failed({ code: 'validation.failed', fields });

/**
 * A `bought-together` shelf pairs with a product: only the product system page, or a page that
 * can be linked to a product, can ever publish one (a page linked to a product is checked when
 * it is published).
 */
const canPairWithProduct = (template: TemplateDefinition): boolean =>
  template.key === 'system.product' || template.linkable.includes('product');

const isBoughtTogether = (module: ModuleKey, config: ModuleConfig): boolean =>
  module === 'product-shelf' &&
  (config.source as { kind?: string } | undefined)?.kind === 'bought-together';

const maxOf = (slot: SlotDefinition) => Math.min(slot.max, MAX_MODULES_PER_SLOT);

function editableSlot(template: TemplateDefinition, slotKey: string): SlotDefinition | null {
  const slot = template.slots.find((entry) => entry.key === slotKey);
  return slot !== undefined && slot.kind === 'modules' ? slot : null;
}

/** The placements of a new draft: the template's defaults for this page. */
export function defaultPlacements(
  template: TemplateDefinition,
  page: { readonly title: string },
  nextId: () => string,
): Placements {
  return placementsFrom(template, template.defaults(page), nextId);
}

/**
 * Placements built from a fixed list of modules per slot: the template's defaults, or the
 * Market's starting text of a system page (footer pages phase 1). Both are checked files or code,
 * so one that does not pass its own module's check is a bug.
 */
export function placementsFrom(
  template: TemplateDefinition,
  defaults: Readonly<Record<string, readonly DefaultPlacement[]>>,
  nextId: () => string,
): Placements {
  const out: Record<string, Placement[]> = {};
  for (const slot of template.slots) {
    if (slot.kind !== 'modules') continue;
    out[slot.key] = (defaults[slot.key] ?? []).slice(0, maxOf(slot)).map((entry) => {
      const parsed = parseModuleConfig(entry.module, entry.config);
      if (!parsed.ok || !slot.modules.includes(entry.module)) {
        throw new Error(`storefront.default-invalid:${template.key}.${slot.key}`);
      }
      return {
        id: nextId(),
        module: entry.module,
        enabled: true,
        config: parsed.config,
        revision: 1,
      };
    });
  }
  return Object.freeze(out);
}

/**
 * Reads a stored `placements` value back, re-checking every placement against the template as it
 * is now. A placement that no longer fits (a module dropped from a slot, a setting the module no
 * longer accepts) is left out, never served unchecked; `dropped` counts them.
 */
export function readPlacements(
  template: TemplateDefinition,
  stored: unknown,
): { readonly placements: Placements; readonly dropped: number } {
  const out: Record<string, Placement[]> = {};
  let dropped = 0;
  const source = isRecord(stored) ? stored : {};
  for (const slot of template.slots) {
    if (slot.kind !== 'modules') continue;
    const entries = Array.isArray(source[slot.key]) ? (source[slot.key] as unknown[]) : [];
    const kept: Placement[] = [];
    for (const entry of entries) {
      const placement = storedPlacement(template, slot, entry);
      if (placement === null || kept.length >= maxOf(slot)) dropped += 1;
      else kept.push(placement);
    }
    out[slot.key] = kept;
  }
  for (const key of Object.keys(source)) {
    if (editableSlot(template, key) === null && Array.isArray(source[key])) {
      dropped += (source[key] as unknown[]).length;
    }
  }
  return { placements: Object.freeze(out), dropped };
}

function storedPlacement(
  template: TemplateDefinition,
  slot: SlotDefinition,
  entry: unknown,
): Placement | null {
  if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.enabled !== 'boolean') {
    return null;
  }
  if (!isModuleKey(entry.module) || !slot.modules.includes(entry.module)) return null;
  const parsed = parseModuleConfig(entry.module, entry.config);
  if (parsed.ok && isBoughtTogether(entry.module, parsed.config) && !canPairWithProduct(template)) {
    return null;
  }
  const revision =
    typeof entry.revision === 'number' &&
    Number.isSafeInteger(entry.revision) &&
    entry.revision >= 1
      ? entry.revision
      : 1;
  return parsed.ok
    ? {
        id: entry.id,
        module: entry.module,
        enabled: entry.enabled,
        config: parsed.config,
        revision,
      }
    : null;
}

/** The JSON value stored in `page_versions.placements`. */
export const storedPlacements = (placements: Placements): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(placements).map(([key, list]) => [
      key,
      list.map((entry) => ({
        id: entry.id,
        module: entry.module,
        enabled: entry.enabled,
        config: entry.config,
        revision: entry.revision,
      })),
    ]),
  );

/** The most one module's stored settings, and one version's placements, may take (JSON bytes). */
export const MAX_PLACEMENT_BYTES = 32 * 1024;
export const MAX_VERSION_BYTES = 256 * 1024;

const jsonBytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8');

/**
 * Size problems of a version about to be stored: each module within {@link MAX_PLACEMENT_BYTES}
 * and the whole within {@link MAX_VERSION_BYTES}, so a buyer's read of a page stays small.
 */
export function sizeProblems(placements: Placements): Problems {
  const problems: Problems = [];
  for (const [slot, list] of Object.entries(placements)) {
    list.forEach((entry, index) => {
      if (jsonBytes(entry) > MAX_PLACEMENT_BYTES) problem(problems, at(slot, index), 'too-large');
    });
  }
  if (problems.length === 0 && jsonBytes(storedPlacements(placements)) > MAX_VERSION_BYTES) {
    problem(problems, 'placements', 'too-large');
  }
  return problems;
}

export interface AddInput {
  readonly module: unknown;
  readonly config: unknown;
  /** 0-based; absent: at the end. */
  readonly position?: unknown;
  readonly enabled?: unknown;
}

/** Adds a module to a slot, at `position` or at the end. */
export function addPlacement(
  template: TemplateDefinition,
  placements: Placements,
  slotKey: string,
  input: AddInput,
  id: string,
): Change {
  const slot = editableSlot(template, slotKey);
  if (slot === null) return failed({ code: 'storefront.slot-not-found' });
  const problems: Problems = [];
  if (!isModuleKey(input.module)) {
    problem(problems, 'module', input.module === undefined ? 'required' : 'enum');
    return invalid(problems);
  }
  if (!slot.modules.includes(input.module)) {
    problem(problems, 'module', 'not-allowed-in-slot');
    return invalid(problems);
  }
  const current = placements[slotKey] ?? [];
  const position = input.position === undefined ? current.length : input.position;
  if (
    typeof position !== 'number' ||
    !Number.isInteger(position) ||
    position < 0 ||
    position > current.length
  ) {
    problem(problems, 'position', 'range');
  }
  const enabled = input.enabled === undefined ? true : input.enabled;
  if (typeof enabled !== 'boolean') problem(problems, 'enabled', 'type');
  const parsed = parseModuleConfig(input.module, input.config);
  if (!parsed.ok) problems.push(...parsed.problems);
  else if (isBoughtTogether(input.module, parsed.config) && !canPairWithProduct(template)) {
    problem(problems, 'config.source.kind', 'needs-product-page');
  }
  if (problems.length > 0 || !parsed.ok) return invalid(problems);
  if (current.length >= maxOf(slot)) return failed({ code: 'storefront.slot-full' });
  if (placementCount(placements) >= MAX_MODULES_PER_PAGE) {
    return failed({ code: 'storefront.page-modules-full' });
  }
  if (input.module === 'showcase' && showcaseRefs(placements).length >= MAX_SHOWCASES_PER_PAGE) {
    return failed({ code: 'storefront.page-showcases-full' });
  }
  if (input.module === 'slider' && sliderRefs(placements).length >= MAX_SLIDERS_PER_PAGE) {
    return failed({ code: 'storefront.page-sliders-full' });
  }
  const next = [...current];
  next.splice(position as number, 0, {
    id,
    module: input.module,
    enabled: enabled as boolean,
    config: parsed.config,
    revision: 1,
  });
  return done({ ...placements, [slotKey]: next });
}

/** Replaces a placement's settings, switches it on or off, or both. */
export function updatePlacement(
  template: TemplateDefinition,
  placements: Placements,
  slotKey: string,
  placementId: string,
  input: { readonly config?: unknown; readonly enabled?: unknown; readonly revision?: unknown },
): Change {
  const slot = editableSlot(template, slotKey);
  if (slot === null) return failed({ code: 'storefront.slot-not-found' });
  const current = placements[slotKey] ?? [];
  const index = current.findIndex((entry) => entry.id === placementId);
  if (index < 0) return failed({ code: 'storefront.placement-not-found' });
  const problems: Problems = [];
  if (input.config === undefined && input.enabled === undefined) {
    problem(problems, '', 'required');
    return invalid(problems);
  }
  if (input.enabled !== undefined && typeof input.enabled !== 'boolean') {
    problem(problems, 'enabled', 'type');
  }
  if (
    input.revision !== undefined &&
    (typeof input.revision !== 'number' ||
      !Number.isSafeInteger(input.revision) ||
      input.revision < 1)
  ) {
    problem(problems, 'revision', 'format');
  }
  const before = current[index]!;
  let config = before.config;
  if (input.config !== undefined) {
    const parsed = parseModuleConfig(before.module, input.config);
    if (!parsed.ok) problems.push(...parsed.problems);
    else if (isBoughtTogether(before.module, parsed.config) && !canPairWithProduct(template)) {
      problem(problems, 'config.source.kind', 'needs-product-page');
    } else config = parsed.config;
  }
  if (problems.length > 0) return invalid(problems);
  if (input.revision !== undefined && input.revision !== before.revision) {
    return failed({ code: 'storefront.module-changed' });
  }
  const next = [...current];
  next[index] = {
    ...before,
    config,
    enabled: input.enabled === undefined ? before.enabled : (input.enabled as boolean),
    revision: before.revision + 1,
  };
  return done({ ...placements, [slotKey]: next });
}

export function removePlacement(
  template: TemplateDefinition,
  placements: Placements,
  slotKey: string,
  placementId: string,
): Change {
  if (editableSlot(template, slotKey) === null)
    return failed({ code: 'storefront.slot-not-found' });
  const current = placements[slotKey] ?? [];
  if (!current.some((entry) => entry.id === placementId)) {
    return failed({ code: 'storefront.placement-not-found' });
  }
  return done({ ...placements, [slotKey]: current.filter((entry) => entry.id !== placementId) });
}

/** Puts a slot's placements in the given order; `order` must name each of them exactly once. */
export function reorderPlacements(
  template: TemplateDefinition,
  placements: Placements,
  slotKey: string,
  order: unknown,
): Change {
  if (editableSlot(template, slotKey) === null)
    return failed({ code: 'storefront.slot-not-found' });
  const current = placements[slotKey] ?? [];
  const problems: Problems = [];
  if (
    !Array.isArray(order) ||
    order.length !== current.length ||
    order.some((id) => typeof id !== 'string') ||
    new Set(order).size !== order.length
  ) {
    problem(problems, 'placementIds', Array.isArray(order) ? 'mismatch' : 'type');
    return invalid(problems);
  }
  const byId = new Map(current.map((entry) => [entry.id, entry]));
  const next = (order as string[]).map((id) => byId.get(id));
  if (next.some((entry) => entry === undefined)) {
    problem(problems, 'placementIds', 'mismatch');
    return invalid(problems);
  }
  return done({ ...placements, [slotKey]: next as Placement[] });
}

/**
 * What stops a version from being published: a slot under its minimum (counting the modules that
 * are switched on), or a module that needs the page's linked entity (or, for a spotlight or a bought-together
 * shelf, a product) on a page that has none.
 */
export function publishProblems(
  template: TemplateDefinition,
  placements: Placements,
  linkedType: LinkedType | null,
  /** With a layout: the placements of its shown sections; the others count as switched off. */
  shown?: ReadonlySet<string>,
): Problems {
  const problems: Problems = [];
  for (const slot of template.slots) {
    if (slot.kind !== 'modules') continue;
    const list = placements[slot.key] ?? [];
    const visible = list.filter((entry) => entry.enabled && (shown?.has(entry.id) ?? true));
    if (visible.length < slot.min) {
      problem(problems, at('slots', slot.key), 'too-few-modules');
    }
    list.forEach((entry, index) => {
      if (!entry.enabled) return;
      const source = entry.config.source as { kind?: string } | undefined;
      if (entry.module === 'product-shelf' && source?.kind === 'linked' && linkedType === null) {
        problem(problems, at(at('slots', slot.key), index), 'needs-linked-entity');
      }
      if (
        isBoughtTogether(entry.module, entry.config) &&
        template.key !== 'system.product' &&
        linkedType !== 'product'
      ) {
        problem(problems, at(at('slots', slot.key), index), 'needs-product-page');
      }
      if (
        entry.module === 'product-spotlight' &&
        entry.config.productId === undefined &&
        linkedType !== 'product'
      ) {
        problem(problems, at(at('slots', slot.key), index), 'needs-linked-product');
      }
    });
  }
  return [...problems, ...planPublishProblems(placements, shown)];
}

export interface ServedSlot {
  readonly key: string;
  readonly kind: 'modules' | 'fixed';
  readonly width: 'full' | 'column';
  readonly modules: readonly {
    readonly id: string;
    readonly module: ModuleKey;
    readonly config: ModuleConfig;
  }[];
}

/**
 * What a buyer sees: every slot of the template in order, with its switched-on modules (with a
 * layout, in layout order and only those of its shown sections, so an older buyer site that
 * draws slots alone still shows the right modules in the right order).
 */
export const servedSlots = (
  template: TemplateDefinition,
  placements: Placements,
  shown?: ReadonlySet<string>,
): ServedSlot[] =>
  template.slots.map((slot) => ({
    key: slot.key,
    kind: slot.kind,
    width: slot.width,
    modules: (placements[slot.key] ?? [])
      .filter((entry) => entry.enabled && (shown?.has(entry.id) ?? true))
      .map((entry) => ({ id: entry.id, module: entry.module, config: entry.config })),
  }));

/** Counts for the audit: modules in all slots. */
export const placementCount = (placements: Placements): number =>
  Object.values(placements).reduce((sum, list) => sum + list.length, 0);

/** The mark of a gap in a starting text that a person must fill before the page goes live. */
const PLACEHOLDER = /\{\{[^{}]*\}\}/;

/**
 * A `placeholder` problem for every switched-on module that still holds a `{{...}}` gap
 * (footer pages phase 1): a starting legal text names the company, ABN and address as gaps, and
 * the page cannot be published until someone writes them in.
 */
export function placeholderProblems(placements: Placements): Problems {
  const problems: Problems = [];
  for (const [slotKey, list] of Object.entries(placements)) {
    list.forEach((entry, index) => {
      if (entry.enabled && holdsPlaceholder(entry.config)) {
        problem(problems, at(at('slots', slotKey), index), 'placeholder');
      }
    });
  }
  return problems;
}

function holdsPlaceholder(value: unknown, depth = 0): boolean {
  if (depth > 8) return false;
  if (typeof value === 'string') return PLACEHOLDER.test(value);
  if (Array.isArray(value)) return value.some((entry) => holdsPlaceholder(entry, depth + 1));
  if (isRecord(value))
    return Object.values(value).some((entry) => holdsPlaceholder(entry, depth + 1));
  return false;
}

/** A module of a version that names a record of a library: where it sits. */
interface LibraryRef {
  readonly slotKey: string;
  readonly index: number;
  readonly placementId: string;
  readonly enabled: boolean;
}
/** One `showcase` module of a version and the showcase it names. */
export interface ShowcaseRef extends LibraryRef {
  readonly showcaseId: string;
}
/** One `slider` module of a version and the slider it names. */
export interface SliderRef extends LibraryRef {
  readonly sliderId: string;
}

function libraryRefs(placements: Placements, module: ModuleKey, key: string) {
  return Object.entries(placements).flatMap(([slotKey, list]) =>
    list.flatMap((entry, index) => {
      const id = entry.module === module ? entry.config[key] : undefined;
      return typeof id === 'string'
        ? [{ id, ref: { slotKey, index, placementId: entry.id, enabled: entry.enabled } }]
        : [];
    }),
  );
}

/** The `showcase` modules of a version, switched on or off, in slot order. */
export const showcaseRefs = (placements: Placements): ShowcaseRef[] =>
  libraryRefs(placements, 'showcase', 'showcaseId').map(({ id, ref }) => ({
    ...ref,
    showcaseId: id,
  }));

/** The `slider` modules of a version, switched on or off, in slot order. */
export const sliderRefs = (placements: Placements): SliderRef[] =>
  libraryRefs(placements, 'slider', 'sliderId').map(({ id, ref }) => ({ ...ref, sliderId: id }));
