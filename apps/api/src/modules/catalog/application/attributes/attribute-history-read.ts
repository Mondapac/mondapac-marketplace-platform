import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext, Result } from '@mondapac/shared-kernel';
import { type AccessDeclaration } from '../../../../platform/authz';
import type { ChangeActorSource } from '../../../../platform/audit/change-trail';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_ATTRIBUTE_VIEW } from '../../contracts/permissions';
import { invalid, type ValidationFailure } from '../brands/brand-views';
import { changesBetween } from '../attributes/attribute-admin-views';
import {
  HISTORY_GROUPS,
  HISTORY_SCAN_MAX,
  HISTORY_SEARCH_MAX,
  isBulk,
  matchesSearch,
  orderedChanges,
  summaryOfChanges,
  wordChange,
  type GroupCount,
  type HistoryChange,
  type HistoryGroup,
} from '../attributes/attribute-history-views';
import type {
  AttributeAdminReader,
  AttributeRevisionRecord,
} from '../ports/attribute-admin.reader';
import type { Id } from '@mondapac/shared-kernel';

// The revision history of one attribute (revision history design, phase 1): the revision list,
// the changes of one revision, the changes of all revisions (the Changes view) and its export.
// All four are read-only, keyset paged (no silent cap) and name the author through identity's
// change-actors rule, so who may be named is identity's alone.

export interface AttributeHistoryDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly attributeAdminReader: AttributeAdminReader;
  readonly actors: ChangeActorSource;
}

/** Who made a revision, as the asking admin may see it. */
export interface RevisionAuthor {
  /** `member`: an admin, named when identity can; `system`: the seed or a job. */
  readonly kind: 'member' | 'platform' | 'system';
  readonly displayName: string | null;
}

export interface RevisionItem {
  readonly no: number;
  readonly at: string;
  readonly by: RevisionAuthor;
  /** `seed` (loaded by the platform) or `admin` (edited in the panel). */
  readonly source: 'seed' | 'admin';
  /** More than {@link BULK_CHANGE_MIN} changes. */
  readonly bulk: boolean;
  /** The first revision: shown as "Created", with no changes. */
  readonly created: boolean;
  readonly summary: readonly GroupCount[];
}

export interface ChangeRow extends HistoryChange {
  readonly revisionNo: number;
  readonly at: string;
  readonly by: RevisionAuthor;
  readonly source: 'seed' | 'admin';
}

export type AttributeHistoryFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'attribute.not-found' }
  | { readonly code: 'revision.not-found' }
  | ValidationFailure;

export const ACCESS: AccessDeclaration = {
  name: '',
  rule: { kind: 'permissions', allOf: [CATALOG_ATTRIBUTE_VIEW.key] },
};

export const isAdmin = (context: CallContext): boolean =>
  context.actor.kind === 'authenticated' && context.actor.population === 'admin';

/** A revision with the changes against its predecessor, worded and grouped. */
export interface Walked {
  readonly revision: AttributeRevisionRecord;
  readonly changes: readonly HistoryChange[];
}

/**
 * Up to `count` revisions older than `below`, newest first, each with its changes; `more` says an
 * older one exists. One read-only unit; `null` when the attribute is not in the Market.
 */
export async function walk(
  deps: AttributeHistoryDependencies,
  market: MarketContext,
  id: Id<'AttributeDefinition'>,
  below: number | null,
  count: number,
): Promise<
  Result<{ walked: readonly Walked[]; more: boolean } | null, { code: 'access.unavailable' }>
> {
  const read = await deps.unitOfWork.run(
    market,
    async () => {
      const definition = await deps.attributeAdminReader.definition(market, id);
      if (definition === null) return ok(null);
      return ok(await deps.attributeAdminReader.revisionsBelow(market, id, below, count + 1));
    },
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'access.unavailable' });
  if (read.value === null) return ok(null);
  const revisions = read.value;
  const walked = revisions.slice(0, count).map((revision, index) => {
    const previous = revisions[index + 1];
    return {
      revision,
      changes: orderedChanges(
        (previous === undefined ? [] : changesBetween(previous, revision)).map(wordChange),
      ),
    };
  });
  return ok({ walked, more: revisions.length > count });
}

/** The most accounts one identity name lookup takes. */
const ACTOR_BATCH = 100;

/** Names the authors of the walked revisions, outside any unit. */
export async function authorsOf(
  deps: AttributeHistoryDependencies,
  context: CallContext,
  revisions: readonly AttributeRevisionRecord[],
): Promise<
  Result<(revision: AttributeRevisionRecord) => RevisionAuthor, { code: 'access.unavailable' }>
> {
  const ids = [
    ...new Set(
      revisions.flatMap((revision) =>
        revision.authorAccountId === null ? [] : [revision.authorAccountId as string],
      ),
    ),
  ];
  // Identity names at most 100 accounts a call (MAX_CHANGE_ACTOR_IDS): ask in batches.
  const labels = new Map<string, { kind: 'member' | 'platform'; displayName: string | null }>();
  try {
    for (let start = 0; start < ids.length; start += ACTOR_BATCH) {
      const batch = await deps.actors.labelsOf(context, ids.slice(start, start + ACTOR_BATCH));
      for (const [id, label] of batch) labels.set(id, label);
    }
  } catch {
    return err({ code: 'access.unavailable' });
  }
  return ok((revision) => {
    if (revision.authorAccountId === null) return { kind: 'system', displayName: null };
    const label = labels.get(revision.authorAccountId);
    return label === undefined
      ? { kind: 'member', displayName: null }
      : { kind: label.kind, displayName: label.displayName };
  });
}

export const sourceOf = (revision: AttributeRevisionRecord): 'seed' | 'admin' =>
  revision.authorKind === 'seed' ? 'seed' : 'admin';

export function itemOf(
  walked: Walked,
  by: (revision: AttributeRevisionRecord) => RevisionAuthor,
): RevisionItem {
  const { revision, changes } = walked;
  return {
    no: revision.revisionNo,
    at: revision.createdAt.toString(),
    by: by(revision),
    source: sourceOf(revision),
    bulk: isBulk(changes),
    created: revision.revisionNo === 1,
    summary: summaryOfChanges(changes),
  };
}

// ---- input readers --------------------------------------------------------------------------

export const intOf = (raw: unknown): number | null =>
  typeof raw === 'number' && Number.isInteger(raw)
    ? raw
    : typeof raw === 'string' && /^\d{1,9}$/.test(raw)
      ? Number(raw)
      : null;

export function limitOf(
  raw: unknown,
  fallback: number,
  max: number,
): Result<number, ValidationFailure> {
  if (raw === undefined) return ok(fallback);
  const value = intOf(raw);
  return value === null || value < 1 || value > max ? invalid('limit', 'range') : ok(value);
}

export function searchOf(raw: unknown): Result<string | null, ValidationFailure> {
  if (raw === undefined) return ok(null);
  if (typeof raw !== 'string') return invalid('q', 'type');
  if ([...raw].length > HISTORY_SEARCH_MAX) return invalid('q', 'too-long');
  const tidy = raw.trim();
  return ok(tidy === '' ? null : tidy);
}

export function groupOf(raw: unknown): Result<HistoryGroup | null, ValidationFailure> {
  if (raw === undefined) return ok(null);
  return typeof raw === 'string' && (HISTORY_GROUPS as readonly string[]).includes(raw)
    ? ok(raw as HistoryGroup)
    : invalid('group', 'unknown');
}

export function dayOf(raw: unknown, path: string): Result<string | null, ValidationFailure> {
  if (raw === undefined) return ok(null);
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return invalid(path, 'format');
  // A real calendar day: 2026-13-45 is refused.
  const date = new Date(`${raw}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw
    ? invalid(path, 'format')
    : ok(raw);
}

export function boolOf(raw: unknown, path: string): Result<boolean, ValidationFailure> {
  if (raw === undefined) return ok(false);
  if (raw === true || raw === 'true') return ok(true);
  if (raw === false || raw === 'false') return ok(false);
  return invalid(path, 'type');
}

export interface ChangeFilter {
  readonly group: HistoryGroup | null;
  readonly q: string | null;
  readonly revision: number | null;
  readonly from: string | null;
  readonly to: string | null;
}

export const FILTER_KEYS = ['group', 'q', 'revision', 'from', 'to'] as const;

export function filterOf(input: Record<string, unknown>): Result<ChangeFilter, ValidationFailure> {
  const group = groupOf(input['group']);
  if (!group.ok) return group;
  const q = searchOf(input['q']);
  if (!q.ok) return q;
  const from = dayOf(input['from'], 'from');
  if (!from.ok) return from;
  const to = dayOf(input['to'], 'to');
  if (!to.ok) return to;
  let revision: number | null = null;
  if (input['revision'] !== undefined) {
    revision = intOf(input['revision']);
    if (revision === null || revision < 1) return invalid('revision', 'format');
  }
  if (from.value !== null && to.value !== null && from.value > to.value) {
    return invalid('from', 'after-to');
  }
  return ok({ group: group.value, q: q.value, revision, from: from.value, to: to.value });
}

export interface Collected {
  readonly rows: readonly (HistoryChange & {
    readonly revision: AttributeRevisionRecord;
  })[];
  readonly next: string | null;
}

/**
 * The matching changes from the newest revision down, at most `want` of them, starting at the
 * cursor. One more than `want` is looked for, so the last page never ends with an empty next.
 */
export async function collect(
  deps: AttributeHistoryDependencies,
  market: MarketContext,
  id: Id<'AttributeDefinition'>,
  filter: ChangeFilter,
  cursor: { revisionNo: number; offset: number } | null,
  want: number,
  /** The export reads every revision (its own 20,000-row cap bounds it); a page does not. */
  unbounded = false,
): Promise<
  Result<Collected | null, { code: 'access.unavailable' } | { code: 'revision.not-found' }>
> {
  const rows: (HistoryChange & { revision: AttributeRevisionRecord })[] = [];
  let next: string | null = null;
  let below: number | null =
    filter.revision !== null ? filter.revision + 1 : cursor === null ? null : cursor.revisionNo + 1;
  let scanned = 0;
  let batchCount = 10;
  let seen = false;
  while (true) {
    const batch = await walk(deps, market, id, below, filter.revision !== null ? 1 : batchCount);
    if (!batch.ok) return batch;
    if (batch.value === null) return ok(null);
    const { walked, more } = batch.value;
    for (const entry of walked) {
      const no = entry.revision.revisionNo;
      if (filter.revision !== null && no !== filter.revision) {
        return err({ code: 'revision.not-found' });
      }
      seen = true;
      scanned += 1;
      const day = entry.revision.createdAt.toString().slice(0, 10);
      // Newest first: once a revision is older than `from`, every older one is too.
      if (filter.from !== null && day < filter.from) return ok({ rows, next: null });
      if (filter.to !== null && day > filter.to) continue;
      const start = cursor !== null && cursor.revisionNo === no ? cursor.offset : 0;
      const kept = entry.changes.filter(
        (change) =>
          (filter.group === null || change.group === filter.group) &&
          (filter.q === null || matchesSearch(change, filter.q)),
      );
      for (let index = start; index < kept.length; index += 1) {
        const change = kept[index];
        if (change === undefined) continue;
        if (rows.length === want) {
          // The row after the page: where the next page starts.
          next = `${no}.${index}`;
          return ok({ rows, next });
        }
        rows.push({ ...change, revision: entry.revision });
      }
    }
    const last = walked[walked.length - 1];
    if (filter.revision !== null || !more || last === undefined) break;
    below = last.revision.revisionNo;
    if (!unbounded && scanned >= HISTORY_SCAN_MAX) {
      // The scan budget is spent (page full or not): resume below the last revision read. A
      // selective filter may therefore answer a short or empty page with a `next`.
      next = `${below - 1}.0`;
      if (below - 1 < 1) next = null;
      break;
    }
    batchCount = Math.min(batchCount * 2, 50);
  }
  if (filter.revision !== null && !seen) return err({ code: 'revision.not-found' });
  return ok({ rows, next });
}

export function cursorOf(
  raw: unknown,
): Result<{ revisionNo: number; offset: number } | null, ValidationFailure> {
  if (raw === undefined) return ok(null);
  const match = typeof raw === 'string' ? /^(\d{1,9})\.(\d{1,9})$/.exec(raw) : null;
  if (match === null) return invalid('after', 'format');
  const revisionNo = Number(match[1]);
  return revisionNo < 1 ? invalid('after', 'format') : ok({ revisionNo, offset: Number(match[2]) });
}

export async function nameRows(
  deps: AttributeHistoryDependencies,
  context: CallContext,
  collected: Collected,
): Promise<Result<readonly ChangeRow[], { code: 'access.unavailable' }>> {
  const names = await authorsOf(
    deps,
    context,
    collected.rows.map((row) => row.revision),
  );
  if (!names.ok) return names;
  return ok(
    collected.rows.map(({ revision, ...change }) => ({
      ...change,
      revisionNo: revision.revisionNo,
      at: revision.createdAt.toString(),
      by: names.value(revision),
      source: sourceOf(revision),
    })),
  );
}
