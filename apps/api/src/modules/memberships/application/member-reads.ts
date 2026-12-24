import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type {
  BuyerLevel,
  LevelProgress,
  MemberBenefit,
  MemberBenefits,
  MemberSubject,
} from '../contracts/memberships.facade';
import { ENTITLEMENT_KEYS, parseEntitlementValue } from '../domain/entitlements';
import { bestBenefits } from '../domain/evaluation/best-benefit';
import { progressOf } from '../domain/evaluation/decide-membership';
import type { BenefitUse } from '../domain/version-content';
import { planRefOf } from './live-plans';
import {
  decide,
  programsOf,
  snapshotOf,
  type EvaluatedMember,
  type MemberSnapshot,
} from './member-evaluation';
import type { MembershipsDependencies } from './memberships-dependencies';
import type { OverrideRecord } from './ports/memberships.repository';

// What a member has at this moment, for the facade. Nothing is written: the same rules as the
// evaluation run on the stored ways in, so a level that ended a minute ago is not shown until the
// next job. Every failure is `unknown`, logged with a code only.

const logger = new Logger('MembershipsReads');

function warn(context: CallContext, msg: string) {
  logger.warn({
    msg,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

interface MemberFacts {
  readonly snapshots: readonly MemberSnapshot[];
  readonly overrides: readonly OverrideRecord[];
}

export async function readMember(
  deps: MembershipsDependencies,
  { market }: CallContext,
  subject: MemberSubject,
): Promise<{
  readonly programs: readonly EvaluatedMember[];
  readonly overrides: readonly OverrideRecord[];
}> {
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run<MemberFacts, never>(
    market,
    async () => {
      const memberId = subject.kind === 'buyer' ? subject.accountId : subject.sellerId;
      const snapshots: MemberSnapshot[] = [];
      for (const program of await programsOf(deps, market, subject.kind)) {
        snapshots.push(await snapshotOf(deps, market, program, memberId, now));
      }
      const overrides: OverrideRecord[] = [];
      if (subject.kind === 'seller') {
        for (const key of ENTITLEMENT_KEYS) {
          const [newest] = await deps.memberships.openOverridesOf(
            market,
            subject.sellerId,
            key,
            now,
          );
          if (newest !== undefined) overrides.push(newest);
        }
      }
      return ok({ snapshots, overrides });
    },
    { readOnly: true },
  );
  if (!read.ok) throw new Error('unit-failed');
  return {
    programs: await Promise.all(
      read.value.snapshots.map((snapshot) => decide(deps, market, snapshot)),
    ),
    overrides: read.value.overrides,
  };
}

/**
 * The version a member has the plan by: the one it holds, or a later one that was published for
 * members too (never worse than what they hold: the publish checks it), else the live one.
 */
export function planInForce({ plans, held, forMembers, decision }: EvaluatedMember) {
  const { effective } = decision;
  const plan = plans.find((entry) => entry.id === effective?.planId);
  if (effective === null || plan === undefined) return null;
  const own = (effective.versionId === null ? null : held.get(effective.versionId)) ?? plan.live;
  const raised = effective.versionId === null ? undefined : forMembers.get(plan.id);
  const version = raised !== undefined && own !== null && raised.number > own.number ? raised : own;
  return { effective, plan: { id: plan.id, key: plan.key, version } };
}

/** A member nobody evaluated yet may have reached more than what is known says. */
export const mayHaveMore = ({ state, decision }: EvaluatedMember): boolean =>
  decision.uncertain && state.member === null;

/**
 * The plan of a buyer. With several programs for buyers on, the oldest one in which the buyer has a
 * plan answers; `memberBenefits` looks at all of them.
 */
export async function readBuyerLevel(
  deps: MembershipsDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
): Promise<BuyerLevel> {
  try {
    const { programs } = await readMember(deps, context, { kind: 'buyer', accountId });
    for (const member of programs) {
      if (mayHaveMore(member)) return { state: 'unknown' };
      const now = planInForce(member);
      if (now === null) continue;
      const { next, keep } = progressOf(member.input, now.effective, member.purchases);
      const above = member.plans.find((plan) => plan.id === next?.planId);
      const progress: LevelProgress = {
        next:
          next === null || above === undefined
            ? null
            : {
                plan: planRefOf(deps, context.market, { ...above, version: above.live }),
                conditions: next.conditions,
              },
        keep,
      };
      return {
        state: 'known',
        planRef: planRefOf(deps, context.market, now.plan),
        until: now.effective.until,
        source: now.effective.kind,
        progress,
      };
    }
    return { state: 'none' };
  } catch {
    warn(context, 'memberships.level-read-failed');
    return { state: 'unknown' };
  }
}

/** What the plans of a member give now, the better of two of a kind. */
export function benefitsOfPlans(
  deps: MembershipsDependencies,
  { market }: CallContext,
  programs: readonly EvaluatedMember[],
) {
  const given = programs.flatMap((member) => {
    const now = planInForce(member);
    const benefits: readonly BenefitUse[] = now?.plan.version?.benefits ?? [];
    return now === null ? [] : [{ benefits, from: planRefOf(deps, market, now.plan) }];
  });
  return bestBenefits(given, { currency: deps.marketFacts.of(market).currency });
}

/** Every benefit of a member's plans, the better of two of a kind; a seller's overrides win. */
export async function readMemberBenefits(
  deps: MembershipsDependencies,
  context: CallContext,
  subject: MemberSubject,
): Promise<MemberBenefits> {
  try {
    const { programs, overrides } = await readMember(deps, context, subject);
    // No program for sellers: the Market is not seeded yet, so what its plans give is not known.
    if (programs.some(mayHaveMore) || (subject.kind === 'seller' && programs.length === 0)) {
      return { state: 'unknown' };
    }
    const fromPlans = benefitsOfPlans(deps, context, programs)
      .filter(({ key }) => !overrides.some((override) => override.entitlementKey === key))
      .map(({ key, value, from }) => ({
        key,
        value,
        source: { kind: 'plan' as const, plan: from },
      }));
    const fromOverrides = ENTITLEMENT_KEYS.flatMap((key): MemberBenefit[] => {
      const override = overrides.find((entry) => entry.entitlementKey === key);
      if (override === undefined) return [];
      const parsed = parseEntitlementValue(key, override.value);
      // As in `ownEntitlements`: an override that cannot be read gives nothing, not the plan's value.
      return parsed.ok
        ? [
            {
              key,
              value: { ...parsed.value },
              source: { kind: 'override', endsAt: override.endsAt },
            },
          ]
        : [];
    });
    return { state: 'known', benefits: [...fromPlans, ...fromOverrides] };
  } catch {
    warn(context, 'memberships.benefits-read-failed');
    return { state: 'unknown' };
  }
}
