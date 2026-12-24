import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { evaluateMember } from '../member-evaluation';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';
import type { MemberKey } from '../ports/members.repository';

export interface ReviewMembersResult {
  readonly evaluated: number;
  readonly failed: number;
  /** False when the run stopped with members left: the next run goes on. */
  readonly finished: boolean;
}

/** Members read at a time. */
const PAGE = 100;
/** A run starts no new member after this long, so it ends within the job's `maxRunMs`. */
const RUN_MS = 90_000;
/** Everyone in a program that is on is looked at once a day, whatever happened to them. */
const STALE_HOURS = 24;

/**
 * `memberships.review-members`: evaluates every member whose plan or level reached its end or start,
 * and once a day every member of a program that is on. Rule `system`, run hourly per hosted Market.
 * One member that fails is counted and does not stop the others; a late run gives the same answer as
 * one in time, because an ended level is counted by its own days.
 */
export class ReviewMembers extends UseCase<
  Record<string, never>,
  ReviewMembersResult,
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.review-members',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('ReviewMembers');

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembershipsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<ReviewMembersResult, MembershipsFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const started = this.deps.clock.now();
    const staleBefore = started.subtract({ hours: STALE_HOURS });
    const inTime = () =>
      this.deps.clock.now().epochMilliseconds - started.epochMilliseconds < RUN_MS;
    let evaluated = 0;
    let failed = 0;
    let after = null as MemberKey | null;
    let finished = false;
    while (!finished && inTime()) {
      const from = after;
      const page = await this.deps.unitOfWork.run<readonly MemberKey[], MembershipsFailure>(
        market,
        async () => ok(await this.deps.members.due(market, started, staleBefore, from, PAGE)),
        { readOnly: true },
      );
      if (!page.ok) return page;
      let done = 0;
      for (const key of page.value) {
        if (!inTime()) break;
        if (await this.review(context, key)) evaluated += 1;
        else failed += 1;
        after = key;
        done += 1;
      }
      finished = done === page.value.length && page.value.length < PAGE;
    }
    if (evaluated > 0 || failed > 0) {
      this.#logger.log({
        msg: 'memberships.review-members',
        evaluated,
        failed,
        finished,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    return ok({ evaluated, failed, finished });
  }

  private async review({ market }: CallContext, key: MemberKey): Promise<boolean> {
    try {
      return (await evaluateMember(this.deps, market, key, { knownOnly: true })).ok;
    } catch {
      return false;
    }
  }
}
