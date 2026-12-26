import { Temporal } from '@mondapac/shared-kernel';
import type { ConditionTree } from '../version-content';
import {
  conditionsOf,
  evaluateTree,
  isPurchaseCondition,
  join,
  purchaseQuestion,
  refundsUndid,
  type GroupResult,
  type Moment,
  type PurchaseQuestion,
  type Purchases,
  type Verdict,
} from './conditions';
import type { PlanRules, VersionRules } from './plan-rules';

// Which plan of a program a member has, and why (membership plan v5.2 sections 5 and 6; build PR 0.2).
// A pure function of the plans, the member's ways in, the purchases and the time: the same code
// answers a read and writes an evaluation. The rules:
//
// - Each way in is a row of its own (a "source"); the plan is the highest-ranked source in force,
//   else the program's default plan.
// - A level reached by conditions (`orders`) lasts whole days in the program's zone, to the end of
//   the last one. Then the days of that period are counted: it goes on, or the plan those days reach
//   takes over. A late evaluation counts the same days.
// - Inside a period only refunds end a level, and never those for a fault of the seller or delivery.
// - What is not known changes nothing: no new level, and no end of one.
// - An admin may pause the program for one member: no plan at all until it is resumed. The ways in go
//   on meanwhile, so the member comes back to what it then has.
// - A program that is off starts nothing and shows no level by conditions; those rows wait. What was
//   bought or given (a pass, months taken with points, an admin's grant, an invite) stays in force to
//   its end.

export const SOURCE_KINDS = ['orders', 'pass', 'points', 'admin', 'invite'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

/**
 * `renewed`, `not-met`, `expired`, `refunded`: the evaluator's; `replaced`: another grant took over;
 * `undone`: the bulk move that gave it was taken back.
 */
export const END_REASONS = [
  'renewed',
  'not-met',
  'expired',
  'refunded',
  'replaced',
  'undone',
] as const;
export type EndReason = (typeof END_REASONS)[number];

/** One way in that has not been ended. */
export interface Source {
  readonly id: string;
  readonly planId: string;
  readonly kind: SourceKind;
  readonly startsAt: Temporal.Instant;
  /** The first instant after it; null for no end. */
  readonly endsAt: Temporal.Instant | null;
  /** The version the member holds to the end; null: always the live one. */
  readonly version: VersionRules | null;
}

export interface DecisionInput {
  readonly now: Temporal.Instant;
  readonly zone: string;
  /** The program is on. */
  readonly open: boolean;
  /** An admin stopped the program for this member. */
  readonly paused: boolean;
  readonly plans: readonly PlanRules[];
  readonly sources: readonly Source[];
}

export interface SourceEnd {
  readonly source: Source;
  readonly at: Temporal.Instant;
  readonly reason: EndReason;
}
/** A new level by conditions. */
export interface SourceStart {
  readonly planId: string;
  readonly version: VersionRules;
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant | null;
}

export interface EffectivePlan {
  readonly planId: string;
  readonly kind: SourceKind | 'default';
  /** Null for the default plan and a source that starts now. */
  readonly sourceId: string | null;
  /** The version the member holds; null: the live one. */
  readonly versionId: string | null;
  /** When the plan ends if nothing else happens; null for no end. */
  readonly until: Temporal.Instant | null;
}

export interface Decision {
  readonly ends: readonly SourceEnd[];
  readonly starts: readonly SourceStart[];
  /** Null: the member is on no plan of the program. */
  readonly effective: EffectivePlan | null;
  /** Something that is not known might give a higher plan than `effective`. */
  readonly uncertain: boolean;
  /** When time alone may change the answer: the next end or start of a source. */
  readonly reviewAt: Temporal.Instant | null;
}

const before = (a: Temporal.Instant, b: Temporal.Instant): boolean =>
  Temporal.Instant.compare(a, b) < 0;
const justBefore = (at: Temporal.Instant): Temporal.Instant => at.subtract({ milliseconds: 1 });

/**
 * The end of a level of `days` that starts at `start`: whole days, so the day it was reached does not
 * use one up. Calendar days of the zone, whatever a clock change does to their length.
 */
export function periodEnd(start: Temporal.Instant, days: number, zone: string): Temporal.Instant {
  return wholeDays(start, { days }, zone);
}

/** As {@link periodEnd}, in calendar months: from 31 January to the end of the last day of February. */
export function monthsEnd(start: Temporal.Instant, months: number, zone: string): Temporal.Instant {
  return wholeDays(start, { months }, zone);
}

function wholeDays(
  start: Temporal.Instant,
  length: { readonly days: number } | { readonly months: number },
  zone: string,
): Temporal.Instant {
  const local = start.toZonedDateTimeISO(zone);
  const midnight = Temporal.ZonedDateTime.compare(local, local.startOfDay()) === 0;
  const end = local.toPlainDate().add(length);
  // A month without the day of the start ends with its own last day, that day included.
  const shorter = 'months' in length && end.day < local.day;
  return end
    .add({ days: midnight && !shorter ? 0 : 1 })
    .toZonedDateTime(zone)
    .toInstant();
}

/** The moment a level's last period is counted at its end: exactly the days it lasted. */
const reviewMoment = (endsAt: Temporal.Instant): Moment => ({
  lastDay: justBefore(endsAt),
  until: endsAt,
});
/** Everything a held level may rest on: the period that earned it, and what was bought since. */
const holdingMoment = (source: Source, now: Temporal.Instant): Moment => ({
  lastDay: justBefore(source.startsAt),
  until: now,
});
/** The purchases so far that will still count when a level ends. */
export const keepingMoment = (endsAt: Temporal.Instant, now: Temporal.Instant): Moment => ({
  lastDay: justBefore(endsAt),
  until: now,
});

const stayTree = (version: VersionRules): ConditionTree | null =>
  version.stay !== null && version.stay.items.length === 0 ? version.entry : version.stay;

/** An empty tree is no way in, or nothing to stay by; for an audience it is everyone. */
const verdictOf = (
  tree: ConditionTree | null,
  moment: Moment,
  purchases: Purchases,
  empty: Verdict = 'not-met',
): Verdict => {
  if (tree === null) return 'unknown';
  return tree.items.length === 0 ? empty : evaluateTree(tree, moment, purchases).verdict;
};
const audienceVerdict = (version: VersionRules | null, moment: Moment, purchases: Purchases) =>
  verdictOf(version?.audience ?? null, moment, purchases, 'met');

/** Whether a plan is for this member now; `questionsOf` asks for all it needs. */
export const audienceNow = (plan: PlanRules, now: Temporal.Instant, purchases: Purchases) =>
  audienceVerdict(plan.live, atNow(now), purchases);

/** Every read the decision and `progressOf` may need, each once. */
export function questionsOf(input: DecisionInput): readonly PurchaseQuestion[] {
  const { now, plans, sources } = input;
  const live = plans.flatMap((plan) => (plan.live === null ? [] : [plan.live]));
  const asked: [VersionRules, Moment][] = live.map((version) => [version, atNow(now)]);
  for (const source of sources) {
    if (source.kind !== 'orders') continue;
    if (source.version !== null) asked.push([source.version, holdingMoment(source, now)]);
    if (source.endsAt === null) continue;
    const moment = before(now, source.endsAt)
      ? keepingMoment(source.endsAt, now)
      : reviewMoment(source.endsAt);
    for (const version of live) asked.push([version, moment]);
  }
  const questions = asked.flatMap(([version, moment]) =>
    [version.audience, version.entry, version.stay].flatMap((tree) =>
      tree === null
        ? []
        : conditionsOf(tree)
            .filter(isPurchaseCondition)
            .map((use) => purchaseQuestion(use, moment)),
    ),
  );
  return [...new Map(questions.map((question) => [questionKey(question), question])).values()];
}

const atNow = (now: Temporal.Instant): Moment => ({ lastDay: now, until: now });

/**
 * The purchases the admin panel shows of a buyer: the longest period a live plan counts, with that
 * condition's smallest order. Null when no plan rests on purchases. Always one of `questionsOf`.
 */
export function activityQuestion({ now, plans }: DecisionInput): PurchaseQuestion | null {
  const asked = plans
    .flatMap(({ live }) => (live === null ? [] : [live.audience, live.entry, live.stay]))
    .flatMap((tree) => (tree === null ? [] : conditionsOf(tree)))
    .filter(isPurchaseCondition)
    .map((use) => purchaseQuestion(use, atNow(now)))
    .sort((a, b) => b.days - a.days || a.minimumOrderMinor - b.minimumOrderMinor);
  return asked[0] ?? null;
}

export const questionKey = (question: PurchaseQuestion): string =>
  [
    question.days,
    question.minimumOrderMinor,
    question.lastDay.epochMilliseconds,
    question.until.epochMilliseconds,
  ].join('|');

export function decideMembership(input: DecisionInput, purchases: Purchases): Decision {
  const { now, zone, open, plans } = input;
  const planOf = new Map(plans.map((plan) => [plan.id, plan]));
  const rankOf = (planId: string): number => planOf.get(planId)?.rank ?? 0;
  const ends: SourceEnd[] = [];
  const starts: SourceStart[] = [];
  let held = [...input.sources];

  const end = (source: Source, at: Temporal.Instant, reason: EndReason) => {
    ends.push({ source, at, reason });
    held = held.filter((other) => other !== source);
  };
  const highestByOrders = (): number =>
    Math.max(
      0,
      ...held.filter((source) => source.kind === 'orders').map((source) => rankOf(source.planId)),
      ...starts.map((start) => rankOf(start.planId)),
    );
  /** Starts the highest plan whose conditions are met at `moment`, if above what is held already. */
  const enter = (moment: Moment, startsAt: Temporal.Instant) => {
    const reached = plans
      .filter((plan) => entryVerdict(plan, moment, purchases) === 'met')
      .sort((a, b) => b.rank - a.rank)[0];
    if (reached?.live == null || reached.rank <= highestByOrders()) return;
    const { lengthDays } = reached.live;
    const endsAt = lengthDays === null ? null : periodEnd(startsAt, lengthDays, zone);
    // A whole period went by before this evaluation: what counts is the present.
    if (endsAt !== null && !before(now, endsAt)) return;
    starts.push({ planId: reached.id, version: reached.live, startsAt, endsAt });
  };

  for (const source of input.sources) {
    if (source.kind !== 'orders' && source.endsAt !== null && !before(now, source.endsAt)) {
      end(source, source.endsAt, 'expired');
    }
  }

  if (open) {
    const levels = input.sources.filter((source) => source.kind === 'orders');
    const due = levels
      .flatMap((source) =>
        source.endsAt !== null && !before(now, source.endsAt)
          ? [{ source, endsAt: source.endsAt }]
          : [],
      )
      .sort((a, b) => Temporal.Instant.compare(a.endsAt, b.endsAt));
    for (const { source, endsAt } of due) {
      const plan = planOf.get(source.planId);
      const moment = reviewMoment(endsAt);
      if (plan?.retired === true) {
        end(source, endsAt, 'expired');
        enter(moment, endsAt);
        continue;
      }
      const live = plan?.live ?? null;
      const verdict =
        live === null
          ? 'unknown'
          : join('all', [
              audienceVerdict(live, moment, purchases),
              verdictOf(stayTree(live), moment, purchases),
            ]);
      if (live === null || verdict === 'unknown') continue;
      if (verdict === 'not-met') {
        end(source, endsAt, 'not-met');
        enter(moment, endsAt);
        continue;
      }
      const next = live.lengthDays === null ? null : periodEnd(endsAt, live.lengthDays, zone);
      if (next !== null && !before(now, next)) {
        end(source, endsAt, 'expired');
        continue;
      }
      end(source, endsAt, 'renewed');
      starts.push({ planId: source.planId, version: live, startsAt: endsAt, endsAt: next });
    }
    for (const source of levels) {
      if (due.some((entry) => entry.source === source) || source.version === null) continue;
      const moment = holdingMoment(source, now);
      const trees = [source.version.entry, stayTree(source.version)];
      if (trees.every((tree) => tree !== null && refundsUndid(tree, moment, purchases))) {
        end(source, now, 'refunded');
      }
    }
    enter(atNow(now), now);
  }

  const inForce: EffectivePlan[] = [
    ...held
      .filter((source) => !before(now, source.startsAt) && (open || source.kind !== 'orders'))
      .map((source) => ({
        planId: source.planId,
        kind: source.kind,
        sourceId: source.id,
        versionId: source.version?.id ?? null,
        until: source.endsAt,
      })),
    ...starts.map((start) => ({
      planId: start.planId,
      kind: 'orders' as const,
      sourceId: null,
      versionId: start.version.id,
      until: start.endsAt,
    })),
  ].filter((entry) => planOf.has(entry.planId));
  const lasting = (at: Temporal.Instant | null): number => at?.epochMilliseconds ?? Infinity;
  const [best] = inForce.sort(
    (a, b) => rankOf(b.planId) - rankOf(a.planId) || lasting(b.until) - lasting(a.until),
  );
  const fallback = open
    ? plans.find((plan) => plan.isDefault && !plan.retired && plan.live !== null)
    : undefined;
  const fallbackVerdict = audienceVerdict(fallback?.live ?? null, atNow(now), purchases);
  const unpaused: EffectivePlan | null =
    best ??
    (fallback !== undefined && fallbackVerdict === 'met'
      ? { planId: fallback.id, kind: 'default', sourceId: null, versionId: null, until: null }
      : null);
  const effective = input.paused ? null : unpaused;
  const rank = effective === null ? 0 : rankOf(effective.planId);
  const times = [
    ...held
      .filter((source) => open || source.kind !== 'orders')
      .flatMap((source) => (before(now, source.startsAt) ? [source.startsAt] : [source.endsAt])),
    ...starts.map((start) => start.endsAt),
  ].filter((at) => at !== null);
  return {
    ends,
    starts,
    effective,
    uncertain:
      open &&
      !input.paused &&
      ((effective === null && fallback !== undefined && fallbackVerdict === 'unknown') ||
        plans.some(
          (plan) => plan.rank > rank && entryVerdict(plan, atNow(now), purchases) === 'unknown',
        )),
    reviewAt: times.sort((a, b) => Temporal.Instant.compare(a, b))[0] ?? null,
  };
}

/** Whether the plan's conditions let a member in; a plan without any has no way in by conditions. */
function entryVerdict(plan: PlanRules, moment: Moment, purchases: Purchases): Verdict {
  if (plan.live === null || plan.retired) return 'not-met';
  return join('all', [
    audienceVerdict(plan.live, moment, purchases),
    verdictOf(plan.live.entry, moment, purchases),
  ]);
}

export interface Progress {
  /** The next plan up that conditions reach, and how far the member is. */
  readonly next: { readonly planId: string; readonly conditions: GroupResult } | null;
  /**
   * How far the member is from keeping the plan it reached by conditions, at its end; null for a
   * level that starts with this very decision.
   */
  readonly keep: GroupResult | null;
}

/** How far a member is from more, and from keeping what it has. Nothing while the program is off. */
export function progressOf(
  input: DecisionInput,
  effective: EffectivePlan | null,
  purchases: Purchases,
): Progress {
  if (!input.open) return { next: null, keep: null };
  const rank = input.plans.find((plan) => plan.id === effective?.planId)?.rank ?? 0;
  const next = input.plans
    .filter(
      (plan) =>
        plan.rank > rank &&
        !plan.retired &&
        plan.live?.entry != null &&
        plan.live.entry.items.length > 0 &&
        audienceVerdict(plan.live, atNow(input.now), purchases) !== 'not-met',
    )
    .sort((a, b) => a.rank - b.rank)[0];
  const held = input.plans.find((plan) => plan.id === effective?.planId);
  const stay =
    effective?.kind === 'orders' && held?.live != null && !held.retired
      ? stayTree(held.live)
      : null;
  return {
    next:
      next?.live?.entry == null
        ? null
        : {
            planId: next.id,
            conditions: evaluateTree(next.live.entry, atNow(input.now), purchases),
          },
    keep:
      stay === null || effective?.until == null || effective.sourceId === null
        ? null
        : evaluateTree(stay, keepingMoment(effective.until, input.now), purchases),
  };
}
