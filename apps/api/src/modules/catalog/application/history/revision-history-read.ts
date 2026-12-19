import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext, Result } from '@mondapac/shared-kernel';
import type { ChangeActorSource } from '../../../../platform/audit/change-trail';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { invalid, type ValidationFailure } from '../brands/brand-views';
import {
  HISTORY_GROUPS,
  HISTORY_SCAN_MAX,
  HISTORY_SEARCH_MAX,
  isBulk,
  matchesSearch,
  orderedChanges,
  summaryOfChanges,
  type GroupCount,
  type HistoryChange,
  type HistoryGroup,
} from './revision-history-views';

// The read side of the shared revision-history pattern (revision history design): the revision
// list, the changes of all revisions (the Changes view) and its export, for any record whose
// revisions are numbered from 1. A record type gives a loader that reads its revisions and says
// how two consecutive ones differ; walking, paging, filtering and naming the author are here.
// The author is named through identity's change-actors rule, so who may be named is identity's.

/** What every revision record carries for the history. */
export interface HistoryRevision {
  readonly revisionNo: number;
  readonly createdAt: Temporal.Instant;
  /** `seed` (loaded by the platform) or `admin` (edited in the panel). */
  readonly authorKind: string;
  /** Null for the seed or a job. */
  readonly authorAccountId: string | null;
}

/**
 * Reads, inside one read-only unit, up to `count` revisions older than `below` (all when null),
 * newest first, and how a revision differs from the one before it (`previous` undefined for the
 * oldest read, which is revision 1 or the predecessor the caller asked one extra for). `null`
 * when the record is not in the Market.
 */
export type HistoryLoader<R extends HistoryRevision> = (
  below: number | null,
  count: number,
) => Promise<{
  readonly revisions: readonly R[];
  readonly diff: (previous: R | undefined, revision: R) => readonly HistoryChange[];
} | null>;

export interface HistoryDependencies {
  readonly unitOfWork: UnitOfWork;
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
  /** The first revision: shown as "Created". */
  readonly created: boolean;
  readonly summary: readonly GroupCount[];
}

export interface ChangeRow extends HistoryChange {
  readonly revisionNo: number;
  readonly at: string;
  readonly by: RevisionAuthor;
  readonly source: 'seed' | 'admin';
}

export const isAdmin = (context: CallContext): boolean =>
  context.actor.kind === 'authenticated' && context.actor.population === 'admin';

/** A revision with the changes against its predecessor, worded and grouped. */
export interface Walked<R extends HistoryRevision> {
  readonly revision: R;
  readonly changes: readonly HistoryChange[];
}

/**
 * Up to `count` revisions older than `below`, newest first, each with its changes; `more` says an
 * older one exists. One read-only unit; `null` when the record is not in the Market.
 */
export async function walk<R extends HistoryRevision>(
  unitOfWork: UnitOfWork,
  market: MarketContext,
  load: HistoryLoader<R>,
  below: number | null,
  count: number,
): Promise<
  Result<{ walked: readonly Walked<R>[]; more: boolean } | null, { code: 'access.unavailable' }>
> {
  const read = await unitOfWork.run(market, async () => ok(await load(below, count + 1)), {
    readOnly: true,
  });
  if (!read.ok) return err({ code: 'access.unavailable' });
  if (read.value === null) return ok(null);
  const { revisions, diff } = read.value;
  const walked = revisions.slice(0, count).map((revision, index) => ({
    revision,
    changes: orderedChanges(diff(revisions[index + 1], revision)),
  }));
  return ok({ walked, more: revisions.length > count });
}

/** The most accounts one identity name lookup takes. */
const ACTOR_BATCH = 100;

/** Names the authors of the walked revisions, outside any unit. */
export async function authorsOf<R extends HistoryRevision>(
  actors: ChangeActorSource,
  context: CallContext,
  revisions: readonly R[],
): Promise<Result<(revision: R) => RevisionAuthor, { code: 'access.unavailable' }>> {
  const ids = [
    ...new Set(
      revisions.flatMap((revision) =>
        revision.authorAccountId === null ? [] : [revision.authorAccountId],
      ),
    ),
  ];
  // Identity names at most 100 accounts a call (MAX_CHANGE_ACTOR_IDS): ask in batches.
  const labels = new Map<string, { kind: 'member' | 'platform'; displayName: string | null }>();
  try {
    for (let start = 0; start < ids.length; start += ACTOR_BATCH) {
      const batch = await actors.labelsOf(context, ids.slice(start, start + ACTOR_BATCH));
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

export const sourceOf = (revision: HistoryRevision): 'seed' | 'admin' =>
  revision.authorKind === 'seed' ? 'seed' : 'admin';

export function itemOf<R extends HistoryRevision>(
  walked: Walked<R>,
  by: (revision: R) => RevisionAuthor,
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

/**
 * The revision list: at most `limit` revisions below `after`, newest first, `bulkOnly` keeping
 * bulk changes only. `next` is the revision number to pass as `after` for the next page. Never a
 * silent cut: when the scan budget runs out first, the page is short and `next` resumes there.
 */
export async function revisionPage<R extends HistoryRevision>(
  deps: HistoryDependencies,
  context: CallContext,
  load: HistoryLoader<R>,
  page: { readonly after: number | null; readonly limit: number; readonly bulkOnly: boolean },
): Promise<
  Result<
    { readonly items: readonly RevisionItem[]; readonly next: number | null } | null,
    { code: 'access.unavailable' }
  >
> {
  const picked: Walked<R>[] = [];
  let below = page.after;
  let next: number | null = null;
  let scanned = 0;
  while (true) {
    const batch = await walk(deps.unitOfWork, context.market, load, below, page.limit);
    if (!batch.ok) return batch;
    if (batch.value === null) return ok(null);
    const { walked, more } = batch.value;
    let stoppedAt: number | null = null;
    for (const entry of walked) {
      scanned += 1;
      if (!page.bulkOnly || isBulk(entry.changes)) picked.push(entry);
      if (picked.length === page.limit) {
        stoppedAt = entry.revision.revisionNo;
        break;
      }
    }
    const last = walked[walked.length - 1];
    if (stoppedAt !== null) {
      // Another revision exists below the one the page ended on when this batch had more
      // entries, or older ones remain.
      const rest = walked.some((entry) => entry.revision.revisionNo < stoppedAt);
      next = rest || more ? stoppedAt : null;
      break;
    }
    if (!more || last === undefined) break;
    below = last.revision.revisionNo;
    if (scanned >= HISTORY_SCAN_MAX) {
      // Not a full page yet but the scan budget is spent: resume from here, never cut.
      next = below;
      break;
    }
  }
  const names = await authorsOf(
    deps.actors,
    context,
    picked.map((entry) => entry.revision),
  );
  if (!names.ok) return names;
  return ok({ items: picked.map((entry) => itemOf(entry, names.value)), next });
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
  try {
    Temporal.PlainDate.from(raw, { overflow: 'reject' });
  } catch {
    return invalid(path, 'format');
  }
  return ok(raw);
}

export function boolOf(raw: unknown, path: string): Result<boolean, ValidationFailure> {
  if (raw === undefined) return ok(false);
  if (raw === true || raw === 'true') return ok(true);
  if (raw === false || raw === 'false') return ok(false);
  return invalid(path, 'type');
}

/** The `after` of the revision list: a revision number from 1, or none. */
export function afterOf(raw: unknown): Result<number | null, ValidationFailure> {
  if (raw === undefined) return ok(null);
  const after = intOf(raw);
  return after === null || after < 1 ? invalid('after', 'format') : ok(after);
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

export interface Collected<R extends HistoryRevision> {
  readonly rows: readonly (HistoryChange & { readonly revision: R })[];
  readonly next: string | null;
}

/**
 * The matching changes from the newest revision down, at most `want` of them, starting at the
 * cursor. One more than `want` is looked for, so the last page never ends with an empty next.
 */
export async function collect<R extends HistoryRevision>(
  unitOfWork: UnitOfWork,
  market: MarketContext,
  load: HistoryLoader<R>,
  filter: ChangeFilter,
  cursor: { revisionNo: number; offset: number } | null,
  want: number,
  /** The export reads every revision (its own 20,000-row cap bounds it); a page does not. */
  unbounded = false,
): Promise<
  Result<Collected<R> | null, { code: 'access.unavailable' } | { code: 'revision.not-found' }>
> {
  const rows: (HistoryChange & { revision: R })[] = [];
  let next: string | null = null;
  let below: number | null =
    filter.revision !== null ? filter.revision + 1 : cursor === null ? null : cursor.revisionNo + 1;
  let scanned = 0;
  let batchCount = 10;
  let seen = false;
  while (true) {
    const batch = await walk(
      unitOfWork,
      market,
      load,
      below,
      filter.revision !== null ? 1 : batchCount,
    );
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

export async function nameRows<R extends HistoryRevision>(
  actors: ChangeActorSource,
  context: CallContext,
  collected: Collected<R>,
): Promise<Result<readonly ChangeRow[], { code: 'access.unavailable' }>> {
  const names = await authorsOf(
    actors,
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

/** The CSV and XLSX columns of a Changes export. */
export const CHANGES_EXPORT_HEAD = [
  'revision',
  'at',
  'by',
  'source',
  'group',
  'change',
  'item',
  'locale',
  'before',
  'after',
] as const;

/** One export row of a named change. */
export const exportRowOf = (row: ChangeRow): (string | number)[] => [
  row.revisionNo,
  row.at,
  row.by.displayName ?? (row.by.kind === 'system' ? 'System' : 'Admin'),
  row.source,
  row.group,
  row.label,
  row.item ?? '',
  row.locale ?? '',
  row.before,
  row.after,
];
