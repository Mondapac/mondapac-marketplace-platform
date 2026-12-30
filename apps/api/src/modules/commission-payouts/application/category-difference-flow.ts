import { createHash } from 'node:crypto';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { ConsumedStepUp } from '../../../platform/authz';
import {
  MARKET_COMMISSION_CANCEL_STEP_UP,
  MARKET_COMMISSION_SCHEDULE_STEP_UP,
} from '../contracts/step-up';
import { CategoryDifferenceCancelled, CategoryDifferenceScheduled } from '../domain/audit';
import {
  differenceAt,
  differenceDirection,
  isDifferenceBps,
  MAX_DIFFERENCE_BPS,
  withDifference,
  type CategoryDifferences,
  type CategoryDifferenceVersion,
} from '../domain/category-difference';
import { CategoryDifferenceDecided, type MARKET_COMMISSION_DECISIONS } from '../domain/events';
import { nextStartAfter, valueAt, type DatedValue } from '../domain/market-commission';
import {
  chainAt,
  changeReason,
  earliestDay,
  hasStarted,
  noticeHoursOf,
  WORSE_NOTICE_HOURS,
  type ChangeDirection,
} from '../domain/market-commission-change';
import { SELLER_RATE_SETTING } from '../domain/seller-setting';
import {
  adminOf,
  askedStart,
  denied,
  guarded,
  invalid,
  isTooEarly,
  sellersHeldUp,
  sellersPending,
  startToken,
  withStoreNames,
  type MarketCommissionDependencies,
  type SellerChangesPending,
} from './market-commission-flow';
import type { CategoryDifferenceRepository } from './ports/category-difference.repository';
import type { CommissionCategories, CommissionCategoryNode } from './ports/commission-categories';
import { spendStepUp, type StepUpFailure } from './step-up';

// The commission difference of a category as an admin's setting (ADR-0077; commission settings PR 8). The
// rules of every other commission value: a preview, a reason, a two-step code given for exactly this
// change, 30 days and a mail to sellers when it is worse for them, 72 hours when it is better. Only one
// change waits along a path of the tree: what a category carries depends on the ones above it.

export type CategoryDifferenceDependencies = Pick<
  MarketCommissionDependencies,
  | 'unitOfWork'
  | 'policy'
  | 'marketCommission'
  | 'terms'
  | 'sellerSettings'
  | 'sellers'
  | 'names'
  | 'storeNames'
  | 'stepUp'
  | 'audit'
  | 'outbox'
  | 'ids'
  | 'clock'
> & {
  readonly differences: CategoryDifferenceRepository;
  readonly categories: CommissionCategories;
};

type CategoryId = Id<'Category'>;
type VersionId = Id<'CategoryDifferenceVersion'>;

export type CategoryDifferenceFailure =
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  /** The Market has no commission settings. */
  | { readonly code: 'commission-payouts.rate-unavailable' }
  /** The category's difference changed since the admin looked. */
  | { readonly code: 'commission-payouts.version-conflict' }
  /** No such category, or one that can hold no products any more. */
  | { readonly code: 'commission-payouts.category-not-found' }
  /** A change of this category waits, or of one above or below it: cancel it first. */
  | {
      readonly code: 'commission-payouts.category-change-pending';
      readonly category: { readonly id: CategoryId; readonly path: string };
    }
  | SellerChangesPending
  | { readonly code: 'commission-payouts.market-commission-not-found' }
  | { readonly code: 'commission-payouts.market-commission-started' }
  | { readonly code: 'commission-payouts.unavailable' }
  | StepUpFailure;

/** How many decisions the page shows, newest first. */
const HISTORY_LIMIT = 200;

/** The words for a category that buyers cannot see: catalog gives it no name. */
export const HIDDEN_CATEGORY = 'Hidden category';

/** The names from the root to the category, as "Pantry > Dates". */
function labelsOf(nodes: readonly CommissionCategoryNode[]): ReadonlyMap<CategoryId, string> {
  const names = new Map(nodes.map(({ id, name }) => [id, name ?? HIDDEN_CATEGORY] as const));
  return new Map(
    nodes.map(({ id, path }) => [
      id,
      [...path]
        .reverse()
        .map((step) => names.get(step) ?? HIDDEN_CATEGORY)
        .join(' > '),
    ]),
  );
}

const startsAtOf = ({ decided }: CategoryDifferenceVersion) => decided?.startsAt ?? null;
const chainOf = (
  live: readonly CategoryDifferenceVersion[],
  id: CategoryId,
  now: Temporal.Instant,
) =>
  chainAt(
    live
      .filter(({ categoryId }) => categoryId === id)
      .map((version) => ({ version, startsAt: startsAtOf(version) })),
    now,
  );

/** The uncancelled versions as every other reader of a commission sees them. */
const differencesOf = (live: readonly CategoryDifferenceVersion[]): CategoryDifferences => {
  const found = new Map<CategoryId, DatedValue<number | null>[]>();
  for (const version of live) {
    const own = found.get(version.categoryId) ?? [];
    own.push({ startsAt: startsAtOf(version), value: version.differenceBps });
    found.set(version.categoryId, own);
  }
  return found;
};

export interface CategoryDifferenceVersionView {
  readonly id: VersionId;
  readonly categoryId: CategoryId;
  readonly categoryPath: string;
  readonly differenceBps: number | null;
  readonly beforeBps: number;
  readonly afterBps: number;
  readonly startsAt: Temporal.Instant;
  readonly state: 'scheduled' | 'in-force' | 'ended' | 'cancelled';
  readonly reason: string;
  readonly scheduledAt: Temporal.Instant;
  readonly scheduledBy: string | null;
  readonly cancelled: {
    readonly at: Temporal.Instant;
    readonly by: string | null;
    readonly reason: string;
  } | null;
}

export interface CategoryDifferenceView {
  readonly categoryId: CategoryId;
  readonly path: string;
  /** False: the category was archived or merged, so no product counts in it any more. */
  readonly inUse: boolean;
  /** Its own points in force; null: none of its own. */
  readonly differenceBps: number | null;
  readonly since: Temporal.Instant | null;
  /** What a change follows: send it back with one. */
  readonly versionId: VersionId;
  readonly next: {
    readonly id: VersionId;
    readonly differenceBps: number | null;
    readonly startsAt: Temporal.Instant;
    readonly cancellable: boolean;
    readonly sellersTold: boolean;
  } | null;
}

export interface CategoryDifferencesView {
  readonly now: Temporal.Instant;
  readonly timeZone: string;
  readonly maxDifferenceBps: number;
  readonly generalRateBps: number;
  readonly generalNext: { readonly rateBps: number; readonly startsAt: Temporal.Instant } | null;
  /** Every category that ever had a difference, in the order of the tree; the ones out of it last. */
  readonly differences: readonly CategoryDifferenceView[];
  /** Every category one can be given to, with the points its products carry now. */
  readonly categories: readonly {
    readonly id: CategoryId;
    readonly path: string;
    readonly effectiveBps: number;
  }[];
  readonly versions: readonly CategoryDifferenceVersionView[];
  readonly sellersWithOwnRate: number;
}

/** An admin reads which categories have a difference, what waits and who decided what. */
export async function viewCategoryDifferences(
  deps: CategoryDifferenceDependencies,
  context: CallContext,
): Promise<Result<CategoryDifferencesView, CategoryDifferenceFailure>> {
  if (adminOf(context) === null) return denied();
  const { market } = context;
  const settings = deps.policy.settings(market);
  if (settings === null) return err({ code: 'commission-payouts.rate-unavailable' });
  const now = deps.clock.now();
  return guarded<CategoryDifferencesView, CategoryDifferenceFailure>(context, async () => {
    // Asked outside the unit: a call into another module.
    const nodes = await deps.categories.all(context);
    const read = await deps.unitOfWork.run(
      market,
      async () =>
        ok({
          commission: await deps.marketCommission.read(market),
          live: await deps.differences.live(market),
          history: await deps.differences.history(market, HISTORY_LIMIT),
          ownRate: (await deps.sellerSettings.havingOwn(market, SELLER_RATE_SETTING, now)).size,
        }),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const { commission, live, history, ownRate } = read.value;
    if (commission === null) return err({ code: 'commission-payouts.rate-unavailable' });
    const names = await deps.names.namesOf(
      context,
      history.flatMap(({ decided, cancelled }) =>
        [decided?.by ?? null, cancelled?.by ?? null].filter((id) => id !== null),
      ),
    );
    const nameOf = (id: Id<'Account'>) => names.get(id) ?? null;
    const labels = labelsOf(nodes);
    const inOrder = [...labels.keys()];
    const place = (id: CategoryId) => (labels.has(id) ? inOrder.indexOf(id) : inOrder.length);
    const differences = differencesOf(live);
    const pathAtDecision = (id: CategoryId) =>
      history.find(({ categoryId }) => categoryId === id)?.decided?.categoryPath ?? HIDDEN_CATEGORY;
    const nextGeneral = nextStartAfter(commission.generalRate, now);
    const views = [...differences.keys()]
      .sort((a, b) => place(a) - place(b))
      .flatMap((categoryId): CategoryDifferenceView[] => {
        const { current, next } = chainOf(live, categoryId, now);
        // A first version comes with the change that follows it, so one always holds.
        if (current === null) return [];
        const waits = next?.version.decided ?? null;
        return [
          {
            categoryId,
            path: labels.get(categoryId) ?? pathAtDecision(categoryId),
            inUse: labels.has(categoryId),
            differenceBps: current.version.differenceBps,
            since: current.startsAt,
            versionId: current.version.id,
            next:
              next === null || waits === null
                ? null
                : {
                    id: next.version.id,
                    differenceBps: next.version.differenceBps,
                    startsAt: waits.startsAt,
                    cancellable: !hasStarted(waits.startsAt, now),
                    sellersTold: waits.noticeHours === WORSE_NOTICE_HOURS,
                  },
          },
        ];
      });
    const stateOf = (version: CategoryDifferenceVersion) => {
      if (version.cancelled !== null) return 'cancelled';
      const { current, next } = chainOf(live, version.categoryId, now);
      if (version.id === next?.version.id) return 'scheduled';
      return version.id === current?.version.id ? 'in-force' : 'ended';
    };
    return ok({
      now,
      timeZone: settings.timeZone,
      maxDifferenceBps: MAX_DIFFERENCE_BPS,
      generalRateBps: valueAt(commission.generalRate, now),
      generalNext:
        nextGeneral === null
          ? null
          : { rateBps: valueAt(commission.generalRate, nextGeneral), startsAt: nextGeneral },
      differences: views,
      categories: nodes.map(({ id, path }) => ({
        id,
        path: labels.get(id)!,
        effectiveBps: differenceAt(differences, path, now) ?? 0,
      })),
      versions: history.flatMap((version): CategoryDifferenceVersionView[] => {
        const { id, categoryId, differenceBps, decided, createdAt, cancelled } = version;
        if (decided === null) return [];
        const { categoryPath, beforeBps, afterBps, startsAt, reason, by } = decided;
        return [
          {
            ...{
              id,
              categoryId,
              categoryPath,
              differenceBps,
              beforeBps,
              afterBps,
              startsAt,
              reason,
            },
            state: stateOf(version),
            scheduledAt: createdAt,
            scheduledBy: nameOf(by),
            cancelled: cancelled === null ? null : { ...cancelled, by: nameOf(cancelled.by) },
          },
        ];
      }),
      sellersWithOwnRate: ownRate,
    });
  });
}

export interface CategoryDifferenceChangeInput {
  readonly categoryId?: unknown;
  /** Basis points, below, at or above 0; null: no difference of its own any more. */
  readonly differenceBps?: unknown;
  /** A day `YYYY-MM-DD` of the Market; null: at once, only for a change that waits for nothing. */
  readonly startsOn?: unknown;
  /** The `versionId` the admin saw; null: the category never had a difference. */
  readonly followsId?: unknown;
}
export interface CategoryDifferenceScheduleInput extends CategoryDifferenceChangeInput {
  readonly reason?: unknown;
}
export interface CategoryDifferenceCancelInput {
  readonly versionId?: unknown;
  readonly reason?: unknown;
}

interface PreparedDifference {
  readonly categoryId: CategoryId;
  readonly categoryPath: string;
  /** The category's own points before and after; null: none of its own. */
  readonly before: number | null;
  readonly after: number | null;
  /** The points its products carry before and after. */
  readonly beforeBps: number;
  readonly afterBps: number;
  /** The commission those make of the general rate that holds at the start. */
  readonly rateBefore: number;
  readonly rateAfter: number;
  /** The categories below it that change with it. */
  readonly categoriesBelow: number;
  readonly direction: ChangeDirection;
  readonly noticeHours: 0 | 72 | 720;
  readonly startsAt: Temporal.Instant;
  readonly earliestDay: string;
  readonly tooEarly: boolean;
  readonly atOnce: boolean;
  /** What the two-step code is asked for. */
  readonly subject: string;
  readonly current: CategoryDifferenceVersion | null;
}

export interface CategoryDifferencePreview extends Omit<PreparedDifference, 'current'> {
  readonly timeZone: string;
  /** The approved sellers it can touch, of all; null when they cannot be counted now. */
  readonly sellers: { readonly touched: number; readonly all: number } | null;
}

const idOf = <K extends string>(raw: unknown): Id<K> | null => {
  const parsed = typeof raw === 'string' ? parseId<K>(raw) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
};

/** Checks a change against what is stored, in an open unit; the preview and the write both ask here. */
async function prepareDifference(
  deps: CategoryDifferenceDependencies,
  context: CallContext,
  nodes: readonly CommissionCategoryNode[],
  input: CategoryDifferenceChangeInput,
  now: Temporal.Instant,
): Promise<Result<PreparedDifference, CategoryDifferenceFailure>> {
  const { market } = context;
  const { differenceBps: after } = input;
  const categoryId = idOf<'Category'>(input.categoryId);
  if (categoryId === null) return invalid('categoryId', 'format');
  if (after !== null && !isDifferenceBps(after)) return invalid('differenceBps', 'range');
  const followsId =
    input.followsId === null ? null : idOf<'CategoryDifferenceVersion'>(input.followsId);
  if (followsId === null && input.followsId !== null) return invalid('followsId', 'format');
  const settings = deps.policy.settings(market);
  const commission = await deps.marketCommission.read(market);
  if (settings === null || commission === null) {
    return err({ code: 'commission-payouts.rate-unavailable' });
  }
  const start = askedStart(input.startsOn, settings.timeZone, now);
  if (!start.ok) return invalid('startsOn', start.error.code);
  const startsAt = start.value;

  const live = await deps.differences.live(market);
  const known = nodes.find(({ id }) => id === categoryId);
  const mine = live.filter((version) => version.categoryId === categoryId);
  // An archived or merged category carries no product: its difference can only be taken away.
  if (known === undefined && (after !== null || mine.length === 0)) {
    return err({ code: 'commission-payouts.category-not-found' });
  }
  const node = known ?? { id: categoryId, path: [categoryId], name: null };
  const labels = labelsOf(nodes);
  const below = nodes.filter(({ id, path }) => id !== categoryId && path.includes(categoryId));
  for (const id of [...node.path, ...below.map((category) => category.id)]) {
    if (chainOf(live, id, now).next !== null) {
      return err({
        code: 'commission-payouts.category-change-pending',
        category: { id, path: labels.get(id) ?? HIDDEN_CATEGORY },
      });
    }
  }
  const current = chainOf(live, categoryId, now).current?.version ?? null;
  if ((current?.id ?? null) !== followsId) {
    return err({ code: 'commission-payouts.version-conflict' });
  }
  const before = current?.differenceBps ?? null;
  if (before === after) return invalid('differenceBps', 'unchanged');
  const held =
    after === null
      ? []
      : await sellersHeldUp(deps, market, SELLER_RATE_SETTING, { differenceBps: after }, now);
  if (held.length > 0) return sellersPending(held);

  const differences = differencesOf(live);
  // Nothing waits along the path, so what is above holds at the start as it holds now.
  const above = differenceAt(differences, node.path.slice(1), now);
  const [beforeBps, afterBps] =
    known === undefined ? [0, 0] : [before ?? above ?? 0, after ?? above ?? 0];
  const direction = differenceDirection(beforeBps, afterBps);
  const noticeHours = noticeHoursOf(direction);
  const earliest = earliestDay(noticeHours, now, settings.timeZone).toString();
  const general = valueAt(commission.generalRate, startsAt);
  const content = JSON.stringify([
    ...[categoryId, before, after, beforeBps, afterBps],
    ...[startToken(input.startsOn, startsAt), followsId],
  ]);
  // A category in between that says something of its own keeps its part of the tree.
  const follows = ({ path }: CommissionCategoryNode) =>
    path
      .slice(0, path.indexOf(categoryId))
      .every((id) => differenceAt(differences, [id], now) === null);
  return ok({
    ...{
      categoryId,
      before,
      after,
      beforeBps,
      afterBps,
      direction,
      noticeHours,
      startsAt,
      current,
    },
    categoryPath: labels.get(categoryId) ?? current?.decided?.categoryPath ?? HIDDEN_CATEGORY,
    rateBefore: withDifference(general, beforeBps),
    rateAfter: withDifference(general, afterBps),
    categoriesBelow: below.filter(follows).length,
    earliestDay: earliest,
    tooEarly: isTooEarly(input.startsOn, earliest, noticeHours),
    atOnce: noticeHours === 0,
    subject: `category-difference:${createHash('sha256').update(content).digest('hex')}`,
  });
}

/** What a difference would do. Nothing is stored. */
export async function previewCategoryDifference(
  deps: CategoryDifferenceDependencies,
  context: CallContext,
  input: CategoryDifferenceChangeInput,
): Promise<Result<CategoryDifferencePreview, CategoryDifferenceFailure>> {
  if (adminOf(context) === null) return denied();
  const { market } = context;
  const now = deps.clock.now();
  const settings = deps.policy.settings(market);
  if (settings === null) return err({ code: 'commission-payouts.rate-unavailable' });
  return guarded<CategoryDifferencePreview, CategoryDifferenceFailure>(context, async () => {
    const nodes = await deps.categories.all(context);
    const read = await deps.unitOfWork.run<
      { change: PreparedDifference; own: ReadonlySet<Id<'Seller'>> },
      CategoryDifferenceFailure
    >(
      market,
      async () => {
        const change = await prepareDifference(deps, context, nodes, input, now);
        if (!change.ok) return change;
        const { startsAt } = change.value;
        return ok({
          change: change.value,
          own: await deps.sellerSettings.keepingOwn(market, SELLER_RATE_SETTING, startsAt),
        });
      },
      { readOnly: true },
    );
    if (!read.ok) return withStoreNames(deps, context, read);
    const { change, own } = read.value;
    const { current: _current, ...shown } = change;
    void _current;
    const approved = await deps.sellers.approved(context);
    return ok({
      ...shown,
      timeZone: settings.timeZone,
      sellers:
        approved === 'unavailable'
          ? null
          : { all: approved.size, touched: [...approved].filter((id) => !own.has(id)).length },
    });
  });
}

export interface CategoryDifferenceRef {
  readonly id: VersionId;
}

/** The event of a decision or a start, in the unit that writes it. */
export const announceDifference = (
  deps: Pick<CategoryDifferenceDependencies, 'outbox'>,
  context: CallContext,
  id: VersionId,
  decision: (typeof MARKET_COMMISSION_DECISIONS)[number],
  now: Temporal.Instant,
) =>
  deps.outbox.append(context, [
    CategoryDifferenceDecided.record({
      aggregateId: id,
      aggregateVersion: decision === 'scheduled' ? 1 : 2,
      occurredAt: now,
      payload: { versionId: id, decision },
    }),
  ]);

const decidedBy = ({ sessionId, verifiedAt }: ConsumedStepUp) => ({
  reasonGiven: true,
  stepUpSessionId: sessionId,
  stepUpVerifiedAt: verifiedAt,
});

/** An admin schedules a difference, with the two-step code given for exactly this one. */
export async function scheduleCategoryDifference(
  deps: CategoryDifferenceDependencies,
  context: CallContext,
  input: CategoryDifferenceScheduleInput,
): Promise<Result<CategoryDifferenceRef, CategoryDifferenceFailure>> {
  const by = adminOf(context);
  if (by === null) return denied();
  const { market } = context;
  const reason = changeReason(input.reason);
  if (reason === null) return invalid('reason', 'length');
  return guarded<CategoryDifferenceRef, CategoryDifferenceFailure>(context, async () => {
    const nodes = await deps.categories.all(context);
    const scheduled = await deps.unitOfWork.run<CategoryDifferenceRef, CategoryDifferenceFailure>(
      market,
      async () => {
        // Before anything is read: another admin may plan a change above or below this category.
        await deps.differences.lock(market);
        const now = deps.clock.now();
        const prepared = await prepareDifference(deps, context, nodes, input, now);
        if (!prepared.ok) return prepared;
        const change = prepared.value;
        if (change.tooEarly) return invalid('startsOn', 'notice');
        const { categoryId, after, beforeBps, afterBps, noticeHours, startsAt } = change;
        const first: CategoryDifferenceVersion | null =
          change.current === null
            ? {
                id: deps.ids.next<'CategoryDifferenceVersion'>(),
                ...{ categoryId, differenceBps: null, decided: null, createdAt: now },
                cancelled: null,
              }
            : null;
        const supersedesId = (change.current ?? first)!.id;
        const version: CategoryDifferenceVersion = {
          id: deps.ids.next<'CategoryDifferenceVersion'>(),
          ...{ categoryId, differenceBps: after, createdAt: now, cancelled: null },
          decided: {
            ...{ startsAt, supersedesId, categoryPath: change.categoryPath },
            ...{ beforeBps, afterBps, noticeHours, by, reason },
          },
        };
        await deps.differences.add(market, first === null ? [version] : [first, version]);
        const spent = await spendStepUp(
          ...([deps, context, MARKET_COMMISSION_SCHEDULE_STEP_UP, change.subject] as const),
        );
        if (!spent.ok) return spent;
        await deps.audit.record(
          context,
          CategoryDifferenceScheduled.entry(version.id, {
            before: {
              categoryId,
              differenceBps: change.before,
              effectBps: beforeBps,
              supersedesId,
            },
            after: {
              ...{ categoryId, differenceBps: after, effectBps: afterBps, startsAt, noticeHours },
              ...decidedBy(spent.value),
            },
          }),
        );
        await announceDifference(deps, context, version.id, 'scheduled', now);
        return ok({ id: version.id });
      },
    );
    return withStoreNames(deps, context, scheduled);
  });
}

/** An admin cancels a difference before its start, with the two-step code given for it. */
export async function cancelCategoryDifference(
  deps: CategoryDifferenceDependencies,
  context: CallContext,
  input: CategoryDifferenceCancelInput,
): Promise<Result<CategoryDifferenceRef, CategoryDifferenceFailure>> {
  const by = adminOf(context);
  if (by === null) return denied();
  const { market } = context;
  const reason = changeReason(input.reason);
  if (reason === null) return invalid('reason', 'length');
  const id = idOf<'CategoryDifferenceVersion'>(input.versionId);
  if (id === null) return err({ code: 'commission-payouts.market-commission-not-found' });
  return guarded<CategoryDifferenceRef, CategoryDifferenceFailure>(context, () =>
    deps.unitOfWork.run<CategoryDifferenceRef, CategoryDifferenceFailure>(market, async () => {
      const now = deps.clock.now();
      const version = await deps.differences.find(market, id);
      // A first version is no decision, so nobody can cancel it.
      if (version === null || version.decided === null) {
        return err({ code: 'commission-payouts.market-commission-not-found' });
      }
      const { categoryId, differenceBps, decided } = version;
      if (version.cancelled !== null) return err({ code: 'commission-payouts.version-conflict' });
      if (hasStarted(decided.startsAt, now)) {
        return err({ code: 'commission-payouts.market-commission-started' });
      }
      if (!(await deps.differences.cancel(market, id, { at: now, by, reason }))) {
        return err({ code: 'commission-payouts.version-conflict' });
      }
      const spent = await spendStepUp(deps, context, MARKET_COMMISSION_CANCEL_STEP_UP, id);
      if (!spent.ok) return spent;
      await deps.audit.record(
        context,
        CategoryDifferenceCancelled.entry(id, {
          before: { categoryId, differenceBps, startsAt: decided.startsAt },
          after: decidedBy(spent.value),
        }),
      );
      await announceDifference(deps, context, id, 'cancelled', now);
      return ok({ id });
    }),
  );
}
