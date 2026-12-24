import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { Logger } from '@nestjs/common';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  conditionsOf,
  isPurchaseCondition,
  type ConditionResult,
  type GroupResult,
} from '../../domain/evaluation/conditions';
import { progressOf, type SourceKind } from '../../domain/evaluation/decide-membership';
import { benefitPiece } from '../../domain/library/benefits';
import type { PlanPresentation } from '../../domain/version-content';
import type { EvaluatedMember } from '../member-evaluation';
import { benefitsOfPlans, mayHaveMore, planInForce, readMember } from '../member-reads';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';
import type { LiveVersion, PlanDetail } from '../ports/plan-builder.repository';

/** How long the buyer is told that the level went down. */
const TOLD_FOR_HOURS = 30 * 24;

/** A plan as its own card shows it. */
export interface ClubPlanView {
  readonly key: string;
  /** By language code; the site picks the buyer's. */
  readonly names: Readonly<Record<string, string>>;
  readonly tone: PlanPresentation['tone'];
}

/** A condition about purchases; any other is only `other`, with nothing of what it asks. */
export interface ClubCondition {
  readonly kind: 'spend' | 'orders' | 'other';
  readonly verdict: ConditionResult['verdict'];
  /** Minor units for `spend`, a count for `orders`; null when it is not known. */
  readonly have: bigint | null;
  readonly need: bigint | null;
  /** The days it is counted over. */
  readonly days: number | null;
  /** The smallest order that counts, in minor units. */
  readonly minOrderMinor: number | null;
}
export interface ClubConditions {
  readonly mode: GroupResult['mode'];
  readonly verdict: GroupResult['verdict'];
  readonly items: readonly (ClubCondition | ClubConditions)[];
}

export interface ClubView {
  /** Of every amount here. */
  readonly currency: string;
  readonly plan: ClubPlanView;
  readonly source: SourceKind | 'default';
  /** The last day of the plan in the program's zone; null for no end. */
  readonly lastDay: Temporal.PlainDate | null;
  /** The plan was reached by conditions and its first reminder is due. */
  readonly endsSoon: boolean;
  /** The higher plan the buyer was on until lately. */
  readonly movedDownFrom: ClubPlanView | null;
  /** The next plan up, with how far the buyer is. */
  readonly next: { readonly plan: ClubPlanView; readonly conditions: ClubConditions } | null;
  /** What keeps the plan after `lastDay`, with how far the buyer is. */
  readonly keep: ClubConditions | null;
  /** The spend that reaches the plan the buyer is on, for the mark on the way to `next`. */
  readonly planSpendMinor: number | null;
  /** Null when it could not be read. */
  readonly benefits:
    readonly { readonly key: string; readonly value: Readonly<Record<string, unknown>> }[] | null;
}

/** `unknown`: a club is on, but the buyer's level could not be worked out. Never read as a level. */
export type OwnClub =
  { readonly state: 'known'; readonly club: ClubView } | { readonly state: 'unknown' };

const planView = (plan: PlanDetail, version: LiveVersion | null = plan.live): ClubPlanView => ({
  key: plan.key,
  names: version?.content.presentation?.names ?? {},
  tone: version?.content.presentation?.tone ?? 'neutral',
});

function conditionView({ key, value, verdict, have, need }: ConditionResult): ClubCondition {
  if (!isPurchaseCondition({ key, value })) {
    return { kind: 'other', verdict, have: null, need: null, days: null, minOrderMinor: null };
  }
  const minimum = value.minOrder as { readonly amountMinor: number } | undefined;
  return {
    kind: key === 'orders.spend' ? 'spend' : 'orders',
    verdict,
    have,
    need,
    days: value.days as number,
    minOrderMinor: minimum?.amountMinor ?? null,
  };
}
const conditionsView = ({ mode, verdict, items }: GroupResult): ClubConditions => ({
  mode,
  verdict,
  items: items.map((item) => ('items' in item ? conditionsView(item) : conditionView(item))),
});

/**
 * `memberships.view-own-club`: the signed-in buyer's own card of the buyer club, all of it from one
 * read of the member. The account comes from the session. `memberships.club-closed` when the buyer is
 * on no plan, so a club that is off cannot be told from none; `memberships.unavailable` when not even
 * that could be read. Rule `own-resources`.
 */
export class ViewOwnClub extends UseCase<object, OwnClub, MembershipsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.view-own-club',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('ViewOwnClub');

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembershipsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<OwnClub, MembershipsFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'customer') {
      return err({ code: 'access.denied' });
    }
    try {
      const { programs } = await readMember(this.deps, context, {
        kind: 'buyer',
        accountId: actor.accountId,
      });
      // As `buyerLevel`: the oldest program in which the buyer has a plan answers.
      for (const member of programs) {
        if (mayHaveMore(member)) return ok({ state: 'unknown' });
        const club = await this.view(context, member, programs);
        if (club !== null) return ok({ state: 'known', club });
      }
      return err({ code: 'memberships.club-closed' });
    } catch {
      this.#logger.warn({
        msg: 'memberships.own-club-read-failed',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'memberships.unavailable' });
    }
  }

  private async view(
    context: CallContext,
    member: EvaluatedMember,
    programs: readonly EvaluatedMember[],
  ): Promise<ClubView | null> {
    const inForce = planInForce(member);
    const plan = member.plans.find((entry) => entry.id === inForce?.plan.id);
    if (inForce === null || plan === undefined) return null;
    const { effective } = inForce;
    const { version } = inForce.plan;
    const { next, keep } = progressOf(member.input, effective, member.purchases);
    const above = member.plans.find((entry) => entry.id === next?.planId);
    // A plan by invitation is not spoken of to who is not on it.
    const open = above?.live?.content.presentation?.visibility === 'public' ? above : undefined;
    return {
      currency: this.deps.marketFacts.of(context.market).currency,
      plan: planView(plan, version),
      source: effective.kind,
      lastDay:
        effective.until
          ?.subtract({ milliseconds: 1 })
          .toZonedDateTimeISO(member.input.zone)
          .toPlainDate() ?? null,
      endsSoon:
        effective.kind === 'orders' &&
        endsSoon(effective.until, version, member.input.now, member.input.zone),
      movedDownFrom: await this.movedDownFrom(context, member, plan),
      next:
        next === null || open === undefined
          ? null
          : { plan: planView(open), conditions: conditionsView(next.conditions) },
      keep: keep === null ? null : conditionsView(keep),
      planSpendMinor: spendOf(member, plan),
      benefits: programs.some(mayHaveMore)
        ? null
        : benefitsOfPlans(this.deps, context, programs)
            .filter(({ key }) => benefitPiece(key)?.audiences.includes('buyer'))
            .map(({ key, value }) => ({ key, value })),
    };
  }

  /** From what was last written, or from what this read finds before the hourly review writes it. */
  private async movedDownFrom(
    { market }: CallContext,
    { program, plans, state, input }: EvaluatedMember,
    plan: PlanDetail,
  ): Promise<ClubPlanView | null> {
    const stored = state.member?.plan ?? null;
    let fromId: string | null = stored?.id ?? null;
    if (stored?.id === plan.id) {
      const read = await this.deps.unitOfWork.run(
        market,
        async () =>
          ok(
            await this.deps.members.lastChange(market, {
              programId: program.id,
              memberId: state.memberId,
            }),
          ),
        { readOnly: true },
      );
      const change = read.ok ? read.value : null;
      const recent =
        change !== null &&
        change.to === plan.id &&
        Temporal.Instant.compare(change.at.add({ hours: TOLD_FOR_HOURS }), input.now) > 0;
      fromId = recent ? change.from : null;
    }
    const from = plans.find((entry) => entry.id === fromId);
    return from !== undefined && from.rank > plan.rank ? planView(from) : null;
  }
}

/** Whether the first reminder the plan's version asks for is due; its days are of the program's zone. */
function endsSoon(
  until: Temporal.Instant | null,
  version: LiveVersion | null,
  now: Temporal.Instant,
  zone: string,
): boolean {
  const days = Math.max(0, ...(version?.content.lifeCycle?.reminderDays ?? []));
  if (until === null || days === 0) return false;
  const from = until.toZonedDateTimeISO(zone).subtract({ days }).toInstant();
  return Temporal.Instant.compare(from, now) <= 0;
}

/** The amount of the plan's own spend condition. */
function spendOf({ input }: EvaluatedMember, plan: PlanDetail): number | null {
  const entry = input.plans.find((rules) => rules.id === plan.id)?.live?.entry ?? null;
  const spend = entry === null ? [] : conditionsOf(entry);
  const amount = spend.find(({ key }) => key === 'orders.spend')?.value.amount as
    { readonly amountMinor: number } | undefined;
  return amount?.amountMinor ?? null;
}
