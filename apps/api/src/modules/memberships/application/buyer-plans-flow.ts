import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { BuyerPlanCount, BuyerPlans, BuyersOnPlan } from '../contracts/memberships.facade';
import { PROGRAMS_LIMIT } from './member-evaluation';
import { allPrograms, NO_FILTER, planNameOf } from './member-list-flow';
import type { MembersDependencies } from './members-dependencies';
import type { MembershipsFailure } from './memberships-failure';
import { adminAccountId } from './memberships-flow';

// The buyers' plans for the admin Customers list: the stored rows, as the Members list and the Club
// card show them, never an evaluation. customers asks for one page (or export chunk) at a time.

/** Customers one call may name: a page of a list or a chunk of an export. */
export const BUYER_PLANS_MAX_ACCOUNTS = 500;
/** Customers one count may be over: the ids go in one call. */
export const BUYER_COUNTS_MAX_ACCOUNTS = 20_000;
const NEWEST = { key: 'since', direction: 'desc' } as const;

export async function buyerPlans(
  deps: MembersDependencies,
  context: CallContext,
  accountIds: readonly Id<'Account'>[],
): Promise<Result<BuyerPlans, MembershipsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  if (accountIds.length > BUYER_PLANS_MAX_ACCOUNTS) {
    return err({ code: 'batch.too-large', max: BUYER_PLANS_MAX_ACCOUNTS });
  }
  const { market } = context;
  return deps.unitOfWork.run<BuyerPlans, MembershipsFailure>(
    market,
    async () => {
      const programs = (await allPrograms(deps, market)).filter(
        ({ program }) => program.audience === 'buyer',
      );
      const members =
        accountIds.length === 0 || programs.length === 0
          ? []
          : await deps.list.page(
              market,
              { ...NO_FILTER, audience: 'buyer', memberIds: accountIds },
              NEWEST,
              { offset: 0, limit: accountIds.length * PROGRAMS_LIMIT },
            );
      return ok({
        programs: programs.map(({ program, plans }) => ({
          id: program.id,
          name: program.name,
          status: program.status,
          plans: plans.map((plan) => ({
            id: plan.id,
            name: planNameOf(deps, market, plan).name,
          })),
        })),
        members: members.map((member) => ({
          accountId: member.memberId as Id<'Account'>,
          programId: member.programId,
          planId: member.plan?.id ?? null,
          paused: member.pause !== null,
        })),
      });
    },
    { readOnly: true },
  );
}

export async function buyersOnPlan(
  deps: MembersDependencies,
  context: CallContext,
  planId: Id<'MembershipPlan'>,
  limit: number,
): Promise<Result<BuyersOnPlan, MembershipsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  return deps.unitOfWork.run<BuyersOnPlan, MembershipsFailure>(
    market,
    async () => {
      const members = await deps.list.page(
        market,
        { ...NO_FILTER, audience: 'buyer', planId },
        NEWEST,
        { offset: 0, limit: limit + 1 },
      );
      return ok({
        accountIds: members.slice(0, limit).map((member) => member.memberId as Id<'Account'>),
        more: members.length > limit,
      });
    },
    { readOnly: true },
  );
}

export async function buyerCounts(
  deps: MembersDependencies,
  context: CallContext,
  accountIds: readonly Id<'Account'>[],
): Promise<Result<readonly BuyerPlanCount[], MembershipsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  if (accountIds.length > BUYER_COUNTS_MAX_ACCOUNTS) {
    return err({ code: 'batch.too-large', max: BUYER_COUNTS_MAX_ACCOUNTS });
  }
  const { market } = context;
  return deps.unitOfWork.run<readonly BuyerPlanCount[], MembershipsFailure>(
    market,
    async () => {
      const counts = await deps.list.onPlans(market, accountIds);
      return ok(
        (await allPrograms(deps, market))
          // The plans of a program that is off are those of the day it was switched off.
          .filter(({ program }) => program.audience === 'buyer' && program.status === 'on')
          .flatMap(({ program, plans }) =>
            plans.flatMap((plan) => {
              const members = counts.get(plan.id) ?? 0;
              if (members === 0) return [];
              const { name } = planNameOf(deps, market, plan);
              return [{ programId: program.id, programName: program.name, name, members }];
            }),
          ),
      );
    },
    { readOnly: true },
  );
}
