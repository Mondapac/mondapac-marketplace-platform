import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { BusinessActivityStatus } from './business-activity';

// The history of a business activity's definition (business activities v2, phase 2). Every write
// of an activity appends a revision holding the whole definition after the change; the changes a
// revision made are found by comparing it with the one before. A `baseline` revision is the
// definition an activity had when its history began (written by the migration, no author).

export const ACTIVITY_REVISION_ACTIONS = [
  'baseline',
  'created',
  'edited',
  'activated',
  'deactivated',
  'deleted',
] as const;
export type ActivityRevisionAction = (typeof ACTIVITY_REVISION_ACTIONS)[number];

/** What a write tells the store about itself; the store adds the definition and the number. */
export interface ActivityRevisionMeta {
  readonly id: Id<'BusinessActivityRevision'>;
  readonly action: Exclude<ActivityRevisionAction, 'baseline'>;
  readonly authorAccountId: Id<'Account'>;
  /** The admin's reason (a deactivation); null otherwise. */
  readonly reason: string | null;
  readonly at: Temporal.Instant;
}

/** The definition a revision holds. */
export interface ActivityDefinition {
  readonly code: string;
  readonly status: BusinessActivityStatus;
  readonly description: string | null;
  /** By locale, in code order. */
  readonly names: readonly { readonly locale: string; readonly name: string }[];
  readonly categoryIds: readonly Id<'Category'>[];
  /** The review checklist in display order (phase 5); empty for revisions saved before it. */
  readonly reviewChecklist: readonly {
    readonly id: Id<'ActivityChecklistItem'>;
    readonly text: string;
  }[];
}

/** A stored revision. */
export interface ActivityRevisionRecord extends ActivityDefinition {
  readonly id: Id<'BusinessActivityRevision'>;
  readonly activityId: Id<'BusinessActivity'>;
  readonly revisionNo: number;
  readonly action: ActivityRevisionAction;
  readonly reason: string | null;
  /** Null only for a baseline. */
  readonly authorAccountId: Id<'Account'> | null;
  readonly createdAt: Temporal.Instant;
}

/**
 * One change of a revision, grouped as the shared revision-history pattern groups them:
 * `settings` (status, description), `added` and `removed` (category branches, checklist items),
 * `changed` (a checklist item's text), `translations` (a name in one locale). Values are raw: the page words them.
 */
export type ActivityChange =
  | {
      readonly group: 'settings';
      readonly field: 'status' | 'description';
      readonly before: string | null;
      readonly after: string | null;
    }
  | {
      readonly group: 'added' | 'removed';
      readonly field: 'category';
      readonly categoryId: Id<'Category'>;
    }
  | {
      readonly group: 'translations';
      readonly field: 'name';
      readonly locale: string;
      readonly before: string | null;
      readonly after: string | null;
    }
  | {
      readonly group: 'added' | 'removed' | 'changed';
      readonly field: 'checklist-item';
      readonly itemId: Id<'ActivityChecklistItem'>;
      /** The text before (null when added) and after (null when removed). */
      readonly before: string | null;
      readonly after: string | null;
    };

/**
 * The changes from `before` to `after` (pure), in display order: settings, categories added,
 * categories removed, checklist items added, removed and changed (in checklist order), names by
 * locale. With no `before` (the first revision) every set value is a
 * change from nothing, so a created activity shows what it was created with.
 */
export function activityChanges(
  before: ActivityDefinition | null,
  after: ActivityDefinition,
): readonly ActivityChange[] {
  const changes: ActivityChange[] = [];
  const status = before?.status ?? null;
  if (status !== after.status) {
    changes.push({ group: 'settings', field: 'status', before: status, after: after.status });
  }
  const description = before?.description ?? null;
  if (description !== after.description) {
    changes.push({
      group: 'settings',
      field: 'description',
      before: description,
      after: after.description,
    });
  }
  const was = new Set<string>(before?.categoryIds ?? []);
  const now = new Set<string>(after.categoryIds);
  for (const id of [...now].sort()) {
    if (!was.has(id))
      changes.push({ group: 'added', field: 'category', categoryId: id as Id<'Category'> });
  }
  for (const id of [...was].sort()) {
    if (!now.has(id)) {
      changes.push({ group: 'removed', field: 'category', categoryId: id as Id<'Category'> });
    }
  }
  const oldItems = new Map((before?.reviewChecklist ?? []).map((item) => [item.id, item.text]));
  const newItems = new Map(after.reviewChecklist.map((item) => [item.id, item.text]));
  for (const item of after.reviewChecklist) {
    if (!oldItems.has(item.id)) {
      changes.push({
        group: 'added',
        field: 'checklist-item',
        itemId: item.id,
        before: null,
        after: item.text,
      });
    }
  }
  for (const item of before?.reviewChecklist ?? []) {
    if (!newItems.has(item.id)) {
      changes.push({
        group: 'removed',
        field: 'checklist-item',
        itemId: item.id,
        before: item.text,
        after: null,
      });
    }
  }
  for (const item of after.reviewChecklist) {
    const was = oldItems.get(item.id);
    if (was !== undefined && was !== item.text) {
      changes.push({
        group: 'changed',
        field: 'checklist-item',
        itemId: item.id,
        before: was,
        after: item.text,
      });
    }
  }
  const oldNames = new Map((before?.names ?? []).map((entry) => [entry.locale, entry.name]));
  const newNames = new Map(after.names.map((entry) => [entry.locale, entry.name]));
  for (const locale of [...new Set([...oldNames.keys(), ...newNames.keys()])].sort()) {
    const from = oldNames.get(locale) ?? null;
    const to = newNames.get(locale) ?? null;
    if (from !== to) {
      changes.push({ group: 'translations', field: 'name', locale, before: from, after: to });
    }
  }
  return changes;
}
