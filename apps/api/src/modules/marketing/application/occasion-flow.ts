import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { OccasionAdded, OccasionChanged, OccasionRemoved, auditOccasionOf } from '../domain/audit';
import { isOccasionYear, type FieldIssue } from '../domain/campaign';
import type { ConfirmedDates } from '../domain/occasion';
import {
  MAX_OCCASIONS,
  marketOccasions,
  nameTaken,
  newOccasionKey,
  parseOccasionTerms,
  type MarketOccasion,
  type OccasionTerms,
} from '../domain/occasion-list';
import { parseOccasionDates, storeOccasionDates } from './calendar-flow';
import type { MarketingFailure } from './failures';
import type { MarketingDependencies } from './marketing-dependencies';
import type { OccasionRecord } from './ports/occasion.repository';
import { invalid, opened, type OpenedMarketing } from './shared';

// The occasions page: an admin adds, changes, hides and removes the occasions of the Market. Campaigns
// keep their occasion, dates and state whatever happens here.

/** Names, the limit and "no campaign has it" are read before the write, so they must still hold after it. */
const SERIALIZABLE = { isolation: 'serializable' } as const;

export interface OccasionRow {
  readonly occasion: MarketOccasion;
  /** Campaigns that have it, in any state; one with any is hidden, never removed. */
  readonly campaigns: number;
  /** The confirmed days in the year of the page; null while no admin confirmed them. */
  readonly dates: {
    readonly startsOn: Temporal.PlainDate;
    readonly endsOn: Temporal.PlainDate;
  } | null;
}

export interface OccasionsPage {
  readonly year: number;
  readonly occasions: readonly OccasionRow[];
}

/** The occasions on the list with their days in one year. */
export async function viewOccasions(
  deps: MarketingDependencies,
  context: CallContext,
  input: { readonly year?: unknown },
): Promise<Result<OccasionsPage, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const { year } = input;
  if (!isOccasionYear(year)) return invalid([{ path: 'year', code: 'value' }]);
  return deps.unitOfWork.run<OccasionsPage, MarketingFailure>(
    context.market,
    async () => {
      const { startingOccasions } = open.value.settings;
      const all = marketOccasions(startingOccasions, await deps.occasions.all(context.market));
      const counts = await deps.occasions.campaignCounts(context.market);
      const confirmed = await deps.occasionDates.ofYears(context.market, [year]);
      const dates = new Map(confirmed.map((one) => [one.key, one]));
      return ok({
        year,
        occasions: all
          .filter((one) => !one.removed)
          .map((occasion) => ({
            occasion,
            campaigns: counts.get(occasion.key) ?? 0,
            dates: dates.get(occasion.key) ?? null,
          })),
      });
    },
    { readOnly: true },
  );
}

export interface OccasionInput {
  readonly terms?: Readonly<Partial<Record<keyof OccasionTerms, unknown>>>;
  /** The days in one year, when the admin gave them; they are confirmed in the same unit. */
  readonly dates?: unknown;
}

interface OccasionChange {
  readonly terms: OccasionTerms;
  readonly dates: Omit<ConfirmedDates, 'key'> | null;
}

function changeOf(input: OccasionInput): Result<OccasionChange, readonly FieldIssue[]> {
  const terms = parseOccasionTerms(input.terms ?? {});
  const given = input.dates ?? null;
  const dates =
    given === null
      ? ok(null)
      : typeof given !== 'object'
        ? err([{ path: 'dates', code: 'type' }])
        : parseOccasionDates(given);
  if (!terms.ok || !dates.ok) {
    return err([
      ...(terms.ok ? [] : terms.error),
      ...(dates.ok ? [] : dates.error.map(({ path, code }) => ({ path: `dates.${path}`, code }))),
    ]);
  }
  return ok({ terms: terms.value, dates: dates.value });
}

async function storeDates(
  deps: MarketingDependencies,
  context: CallContext,
  open: OpenedMarketing,
  key: string,
  dates: OccasionChange['dates'],
): Promise<void> {
  if (dates !== null) await storeOccasionDates(deps, context, open, { key, ...dates });
}

const taken = () => invalid([{ path: 'name', code: 'taken' }]);

export async function addOccasion(
  deps: MarketingDependencies,
  context: CallContext,
  input: OccasionInput,
): Promise<Result<MarketOccasion, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const change = changeOf(input);
  if (!change.ok) return invalid(change.error);
  const { terms, dates } = change.value;
  const { accountId, settings } = open.value;
  const now = deps.clock.now();
  return deps.unitOfWork.run<MarketOccasion, MarketingFailure>(
    context.market,
    async () => {
      const stored = await deps.occasions.all(context.market);
      const all = marketOccasions(settings.startingOccasions, stored);
      if (all.filter((one) => !one.removed).length >= MAX_OCCASIONS) {
        return invalid([{ path: 'name', code: 'too-many' }]);
      }
      if (nameTaken(terms.name, all, null)) return taken();
      // A campaign can still name a template that left Market config: its key is not given again.
      const used = await deps.occasions.campaignCounts(context.market);
      const record: OccasionRecord = {
        ...terms,
        id: deps.ids.next<'Occasion'>(),
        key: newOccasionKey(terms.name, new Set([...all.map((one) => one.key), ...used.keys()])),
        removed: false,
        version: 1,
        createdByAccountId: accountId,
        createdAt: now,
        updatedAt: now,
      };
      if (!(await deps.occasions.save(context.market, record))) {
        return err({ code: 'marketing.changed' });
      }
      await deps.audit.record(
        context,
        OccasionAdded.entry(record.id, { after: auditOccasionOf(record) }),
      );
      await storeDates(deps, context, open.value, record.key, dates);
      return ok(record);
    },
    SERIALIZABLE,
  );
}

export interface OccasionTarget {
  readonly key?: unknown;
  /** The version the admin saw; 0 for a template no admin has changed. */
  readonly expectedVersion?: unknown;
}

interface Found {
  readonly before: MarketOccasion;
  readonly all: readonly MarketOccasion[];
  /** The next version of its row, before the change is put in. */
  readonly next: OccasionRecord;
}

/** The occasion at the version the admin saw. Inside a unit. */
async function occasionAt(
  deps: MarketingDependencies,
  context: CallContext,
  { accountId, settings }: OpenedMarketing,
  target: OccasionTarget,
): Promise<Result<Found, MarketingFailure>> {
  const stored = await deps.occasions.all(context.market);
  const all = marketOccasions(settings.startingOccasions, stored);
  const before = all.find((one) => one.key === target.key && !one.removed);
  if (before === undefined) return err({ code: 'marketing.not-found' });
  if (before.version !== target.expectedVersion) return err({ code: 'marketing.changed' });
  const now = deps.clock.now();
  const row = stored.find((one) => one.key === before.key);
  const next: OccasionRecord = {
    ...before,
    id: row?.id ?? deps.ids.next<'Occasion'>(),
    createdByAccountId: row?.createdByAccountId ?? accountId,
    createdAt: row?.createdAt ?? now,
    updatedAt: now,
    version: before.version + 1,
  };
  return ok({ before, all, next });
}

/** All terms are sent again. The key never changes, so campaigns show the new name. */
export async function editOccasion(
  deps: MarketingDependencies,
  context: CallContext,
  input: OccasionTarget & OccasionInput,
): Promise<Result<MarketOccasion, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const change = changeOf(input);
  if (!change.ok) return invalid(change.error);
  const { terms, dates } = change.value;
  return deps.unitOfWork.run<MarketOccasion, MarketingFailure>(
    context.market,
    async () => {
      const found = await occasionAt(deps, context, open.value, input);
      if (!found.ok) return found;
      const { before, all, next } = found.value;
      // An unchanged name is never refused, so a later template of the config cannot lock the switch.
      if (terms.name !== before.name && nameTaken(terms.name, all, before.key)) return taken();
      // The last possible day belongs to the words it came with.
      const overBy = terms.when === before.when ? before.overBy : undefined;
      const after: OccasionRecord = { ...next, ...terms, overBy };
      if (!(await deps.occasions.save(context.market, after))) {
        return err({ code: 'marketing.changed' });
      }
      const texts = (one: MarketOccasion) =>
        JSON.stringify([one.name, one.when, one.categories, one.suggestedText]);
      await deps.audit.record(
        context,
        OccasionChanged.entry(after.id, {
          before: auditOccasionOf(before),
          after: { ...auditOccasionOf(after), textsChanged: texts(before) !== texts(after) },
        }),
      );
      await storeDates(deps, context, open.value, after.key, dates);
      return ok(after);
    },
    SERIALIZABLE,
  );
}

/** Takes an occasion no campaign has off the list; one that is used is hidden instead. */
export async function removeOccasion(
  deps: MarketingDependencies,
  context: CallContext,
  input: OccasionTarget,
): Promise<Result<{ readonly key: string }, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  return deps.unitOfWork.run<{ readonly key: string }, MarketingFailure>(
    context.market,
    async () => {
      const found = await occasionAt(deps, context, open.value, input);
      if (!found.ok) return found;
      const { before, next } = found.value;
      const counts = await deps.occasions.campaignCounts(context.market);
      if (counts.has(before.key)) return err({ code: 'marketing.in-use' });
      // The row stays, so its key is never given again.
      if (!(await deps.occasions.save(context.market, { ...next, removed: true }))) {
        return err({ code: 'marketing.changed' });
      }
      await deps.audit.record(
        context,
        OccasionRemoved.entry(next.id, { before: auditOccasionOf(before) }),
      );
      return ok({ key: before.key });
    },
    SERIALIZABLE,
  );
}
