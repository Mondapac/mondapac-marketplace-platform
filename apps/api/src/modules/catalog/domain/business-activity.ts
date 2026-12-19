import { err, ok } from '@mondapac/shared-kernel';
import type { Id, Result, Temporal } from '@mondapac/shared-kernel';

// The business activity entity (catalog business-activity package; ADR-0040). An activity such as
// Grocery or Butcher is defined by an admin per Market. It carries a multilingual name, a short
// description and the category branches (level 1 or 2 of the tree, descendants inherit) a seller
// with this activity may reach.
//
//   active <---> inactive
//
// The code is fixed at creation. An activity is deleted only while no seller uses it (the use case
// asks sellers through a port); otherwise it is made inactive.

export const BUSINESS_ACTIVITY_STATUSES = ['active', 'inactive'] as const;
export type BusinessActivityStatus = (typeof BUSINESS_ACTIVITY_STATUSES)[number];

export const ACTIVITY_CODE_MAX = 40;
export const ACTIVITY_NAME_MAX = 80;
export const ACTIVITY_DESCRIPTION_MAX = 300;
/** The most category branches one activity may link. */
export const ACTIVITY_CATEGORIES_MAX = 100;
/** The deepest tree level a linked branch may sit on (0 is a top-level category). */
export const ACTIVITY_CATEGORY_MAX_DEPTH = 1;
/** The most review checklist items one activity may carry (business activities v2, phase 5). */
export const ACTIVITY_CHECKLIST_MAX = 10;
/** The longest review checklist item. */
export const ACTIVITY_CHECKLIST_ITEM_MAX = 120;

const CODE_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const LOCALE_PATTERN = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Control, format and separator characters other than a plain space: never part of a text. */
const HIDDEN_OR_CONTROL = /[\p{C}\p{Zl}\p{Zp}]/u;

export const isActivityCode = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= ACTIVITY_CODE_MAX && CODE_PATTERN.test(value);

/** Inner runs of whitespace become one space and the ends are trimmed. */
export const tidyActivityText = (raw: string): string => raw.replace(/\s+/gu, ' ').trim();

/** The code a name suggests: lower case ASCII words joined by hyphens; `activity` when none is left. */
export function suggestActivityCode(name: string): string {
  const words = name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, ACTIVITY_CODE_MAX)
    .replace(/-+$/gu, '');
  return words === '' ? 'activity' : words;
}

export interface ActivityFieldProblem {
  readonly path: string;
  readonly code: string;
}

/**
 * One item of an activity's review checklist (business activities v2, phase 5; ADR-0040 decision
 * 4): a plain check a reviewer ticks when approving a seller, or a seller's first product, in the
 * activity, such as "Food business registration seen". Admin-panel text in the Market's default
 * locale; never a certification and never a claim word. The id is kept while the item stays, so a
 * reviewer's ticks can name the items they saw.
 */
export interface ReviewChecklistItem {
  readonly id: Id<'ActivityChecklistItem'>;
  readonly text: string;
}

/** The editable content of an activity, validated. Names are by locale, in code order. */
export interface BusinessActivityContent {
  readonly names: readonly { readonly locale: string; readonly name: string }[];
  readonly description: string | null;
  readonly categoryIds: readonly Id<'Category'>[];
  /**
   * The review checklist in display order, or null when the request left it out (an edit then
   * keeps the stored one; a create starts with none). An item without an id is new: the use case
   * gives it one.
   */
  readonly reviewChecklist:
    | readonly {
        readonly id: Id<'ActivityChecklistItem'> | null;
        readonly text: string;
      }[]
    | null;
}

export interface ActivityLocales {
  /** The locale whose name is required. */
  readonly required: string;
  readonly supported: readonly string[];
}

/**
 * Validates the content of a create or an edit. Every field is judged and the problems come back
 * together. Names: an object of locale to text; the required locale must be present, every locale
 * must be supported, a name is 1 to 80 characters without control characters and no two locales
 * of one activity may repeat a name.
 */
export function parseActivityContent(
  input: {
    readonly names?: unknown;
    readonly description?: unknown;
    readonly categoryIds?: unknown;
    readonly reviewChecklist?: unknown;
  },
  locales: ActivityLocales,
  isBlocked: (text: string) => boolean = () => false,
): Result<BusinessActivityContent, readonly ActivityFieldProblem[]> {
  const problems: ActivityFieldProblem[] = [];
  const names: { locale: string; name: string }[] = [];

  const rawNames = input.names;
  if (typeof rawNames !== 'object' || rawNames === null || Array.isArray(rawNames)) {
    problems.push({ path: 'names', code: 'type' });
  } else {
    for (const locale of Object.keys(rawNames).sort()) {
      const path = `names.${locale.slice(0, 16)}`;
      const raw = (rawNames as Record<string, unknown>)[locale];
      if (!LOCALE_PATTERN.test(locale) || !locales.supported.includes(locale)) {
        problems.push({ path, code: 'locale-unsupported' });
        continue;
      }
      if (typeof raw !== 'string') {
        problems.push({ path, code: 'type' });
        continue;
      }
      const tidy = tidyActivityText(raw);
      if (tidy === '') continue; // an empty name is the same as no name for that locale
      if (tidy.length > ACTIVITY_NAME_MAX) problems.push({ path, code: 'too-long' });
      else if (HIDDEN_OR_CONTROL.test(tidy)) problems.push({ path, code: 'chars' });
      else names.push({ locale, name: tidy });
    }
    const requiredPath = `names.${locales.required}`;
    if (
      !names.some((entry) => entry.locale === locales.required) &&
      !problems.some((problem) => problem.path === requiredPath)
    ) {
      problems.push({ path: `names.${locales.required}`, code: 'required' });
    }
    const seen = new Set<string>();
    for (const entry of names) {
      const key = entry.name.toLowerCase();
      if (seen.has(key)) problems.push({ path: `names.${entry.locale}`, code: 'duplicate' });
      seen.add(key);
    }
  }

  let description: string | null = null;
  if (input.description !== undefined && input.description !== null) {
    if (typeof input.description !== 'string') {
      problems.push({ path: 'description', code: 'type' });
    } else {
      const tidy = tidyActivityText(input.description);
      if (tidy.length > ACTIVITY_DESCRIPTION_MAX)
        problems.push({ path: 'description', code: 'too-long' });
      else if (HIDDEN_OR_CONTROL.test(tidy)) problems.push({ path: 'description', code: 'chars' });
      else if (tidy !== '') description = tidy;
    }
  }

  const categoryIds: Id<'Category'>[] = [];
  if (input.categoryIds === undefined) {
    // an absent list is an empty list
  } else if (!Array.isArray(input.categoryIds)) {
    problems.push({ path: 'categoryIds', code: 'type' });
  } else if (input.categoryIds.length > ACTIVITY_CATEGORIES_MAX) {
    problems.push({ path: 'categoryIds', code: 'too-many' });
  } else {
    const seen = new Set<string>();
    input.categoryIds.forEach((id: unknown, index) => {
      if (typeof id !== 'string' || !UUID.test(id)) {
        problems.push({ path: `categoryIds.${index}`, code: 'format' });
      } else if (seen.has(id)) {
        problems.push({ path: `categoryIds.${index}`, code: 'duplicate' });
      } else {
        seen.add(id);
        categoryIds.push(id as Id<'Category'>);
      }
    });
  }

  const reviewChecklist = parseChecklist(input.reviewChecklist, problems);

  // The Market's content filter (a field refused for another reason is not judged twice).
  for (const entry of names) {
    const path = `names.${entry.locale}`;
    if (isBlocked(entry.name) && !problems.some((problem) => problem.path === path)) {
      problems.push({ path, code: 'blocked-term' });
    }
  }
  if (
    description !== null &&
    isBlocked(description) &&
    !problems.some((problem) => problem.path === 'description')
  ) {
    problems.push({ path: 'description', code: 'blocked-term' });
  }
  reviewChecklist?.forEach((item, index) => {
    const path = `reviewChecklist.${index}.text`;
    if (isBlocked(item.text) && !problems.some((problem) => problem.path === path)) {
      problems.push({ path, code: 'blocked-term' });
    }
  });
  if (problems.length > 0) return err(problems);
  return ok({ names, description, categoryIds, reviewChecklist });
}

/**
 * Reads the review checklist of a request: absent or null is "not given"; otherwise an array of at
 * most 10 objects `{ id?, text }`. A text is 1 to 120 characters after tidying, without control
 * characters, and no two items share a text (any case) or an id.
 */
function parseChecklist(
  raw: unknown,
  problems: ActivityFieldProblem[],
): BusinessActivityContent['reviewChecklist'] {
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw)) {
    problems.push({ path: 'reviewChecklist', code: 'type' });
    return null;
  }
  if (raw.length > ACTIVITY_CHECKLIST_MAX) {
    problems.push({ path: 'reviewChecklist', code: 'too-many' });
    return null;
  }
  const items: { id: Id<'ActivityChecklistItem'> | null; text: string }[] = [];
  const ids = new Set<string>();
  const texts = new Set<string>();
  raw.forEach((entry: unknown, index) => {
    const path = `reviewChecklist.${index}`;
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      problems.push({ path, code: 'type' });
      return;
    }
    const record = entry as Record<string, unknown>;
    const unknownKey = Object.keys(record).find((key) => key !== 'id' && key !== 'text');
    if (unknownKey !== undefined) {
      problems.push({ path: `${path}.${unknownKey.slice(0, 32)}`, code: 'unknown' });
      return;
    }
    let id: Id<'ActivityChecklistItem'> | null = null;
    if (record['id'] !== undefined && record['id'] !== null) {
      if (typeof record['id'] !== 'string' || !UUID.test(record['id'])) {
        problems.push({ path: `${path}.id`, code: 'format' });
        return;
      }
      if (ids.has(record['id'])) {
        problems.push({ path: `${path}.id`, code: 'duplicate' });
        return;
      }
      ids.add(record['id']);
      id = record['id'] as Id<'ActivityChecklistItem'>;
    }
    if (typeof record['text'] !== 'string') {
      problems.push({ path: `${path}.text`, code: 'type' });
      return;
    }
    const text = tidyActivityText(record['text']);
    if (text === '') problems.push({ path: `${path}.text`, code: 'required' });
    else if (text.length > ACTIVITY_CHECKLIST_ITEM_MAX) {
      problems.push({ path: `${path}.text`, code: 'too-long' });
    } else if (HIDDEN_OR_CONTROL.test(text)) problems.push({ path: `${path}.text`, code: 'chars' });
    else if (texts.has(text.toLowerCase())) {
      problems.push({ path: `${path}.text`, code: 'duplicate' });
    } else {
      texts.add(text.toLowerCase());
      items.push({ id, text });
    }
  });
  return items;
}

/**
 * The stored checklist after a save: items keep the id they were given when it names an item the
 * activity already has; any other item (no id, or an id the activity does not know) gets a new one.
 */
export function settleChecklist(
  given: NonNullable<BusinessActivityContent['reviewChecklist']>,
  current: readonly ReviewChecklistItem[],
  newId: () => Id<'ActivityChecklistItem'>,
): readonly ReviewChecklistItem[] {
  const known = new Set<string>(current.map((item) => item.id));
  return given.map((item) => ({
    id: item.id !== null && known.has(item.id) ? item.id : newId(),
    text: item.text,
  }));
}

/** A stored activity as the use cases see it. */
export interface BusinessActivityState {
  readonly id: Id<'BusinessActivity'>;
  readonly code: string;
  readonly status: BusinessActivityStatus;
  readonly description: string | null;
  readonly names: readonly { readonly locale: string; readonly name: string }[];
  readonly categoryIds: readonly Id<'Category'>[];
  /** The review checklist in display order; empty when the activity has none. */
  readonly reviewChecklist: readonly ReviewChecklistItem[];
  readonly createdBy: Id<'Account'>;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
  readonly version: number;
}

/** The state of a new, active activity at version 1. */
export function newActivity(input: {
  readonly id: Id<'BusinessActivity'>;
  readonly code: string;
  readonly content: BusinessActivityContent;
  readonly createdBy: Id<'Account'>;
  readonly now: Temporal.Instant;
  /** Numbers the checklist items of the new activity. */
  readonly newItemId: () => Id<'ActivityChecklistItem'>;
}): BusinessActivityState {
  return {
    id: input.id,
    code: input.code,
    status: 'active',
    description: input.content.description,
    names: input.content.names,
    categoryIds: input.content.categoryIds,
    reviewChecklist: settleChecklist(input.content.reviewChecklist ?? [], [], input.newItemId),
    createdBy: input.createdBy,
    createdAt: input.now,
    updatedAt: input.now,
    version: 1,
  };
}
