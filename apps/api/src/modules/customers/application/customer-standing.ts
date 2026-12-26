import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { CustomerSelector } from '../domain/customer-list';
import type { CustomerStandingPeers } from './ports/customer-standing-peers';

// A customer's standing in the shop: the club plan (memberships), the store credit (wallet) and the
// points (loyalty).
// customers keeps no copy: the owners answer for the page that is shown, under their own keys, and
// what they do not answer is named as such, never shown as "no plan" or zero.

/** Customers a club, credit or points filter may match in its owner; more is refused, never cut short. */
export const STANDING_FILTER_MAX = 10_000;

const logger = new Logger('CustomerStanding');

export interface CustomerPlanView {
  readonly programId: string;
  /** Null: on no plan of the program. */
  readonly plan: { readonly id: string; readonly name: string } | null;
  readonly paused: boolean;
}

/**
 * Whether the page may show an owner's column. `hidden`: the admin lacks the owner's key. `none`:
 * the Market has no program for buyers. `off`: the Market's wallet, or its points program, is off. `unavailable`: the owner
 * did not answer.
 */
export interface StandingView {
  readonly club: {
    readonly state: 'shown' | 'hidden' | 'none' | 'unavailable';
    /** The buyer programs and their plans, to name and to filter by. */
    readonly programs: readonly {
      readonly id: string;
      readonly name: string;
      readonly status: 'on' | 'off' | 'retired';
      readonly plans: readonly { readonly id: string; readonly name: string }[];
    }[];
  };
  readonly credit: {
    readonly state: 'shown' | 'hidden' | 'off' | 'unavailable';
    readonly currency: string | null;
  };
  readonly points: { readonly state: 'shown' | 'hidden' | 'off' | 'unavailable' };
}

export interface RowStanding {
  /** One entry a program the customer was evaluated in; null when the club is not shown. */
  readonly clubs: readonly CustomerPlanView[] | null;
  /** Minor units of `credit.currency` as digits; null when the credit is not shown. */
  readonly creditMinor: string | null;
  /**
   * Whole points as digits, `available` below zero after a refund of points that were used; null when
   * the points are not shown.
   */
  readonly points: { readonly available: string; readonly pending: string } | null;
}

export interface Standing extends StandingView {
  of(accountId: string): RowStanding;
}

type Owner = 'club' | 'credit' | 'points';
const WALLET_OFF = 'wallet.disabled';
const POINTS_OFF = 'loyalty.disabled';
/** Answers of an owner that works: not worth a warning. */
const EXPECTED = ['access.denied', WALLET_OFF, POINTS_OFF];

/** Why a balance is not shown. */
const stateOf = (code: string, off: string): 'hidden' | 'off' | 'unavailable' =>
  code === 'access.denied' ? 'hidden' : code === off ? 'off' : 'unavailable';

/** An owner that throws is an owner that did not answer. */
async function ask<T>(
  context: CallContext,
  owner: Owner,
  call: () => Promise<Result<T, { readonly code: string }>>,
): Promise<Result<T, { readonly code: string }>> {
  let answer: Result<T, { readonly code: string }>;
  try {
    answer = await call();
  } catch {
    answer = err({ code: 'access.unavailable' });
  }
  if (!answer.ok && !EXPECTED.includes(answer.error.code)) {
    logger.warn({
      msg: 'customers.standing-unavailable',
      owner,
      code: answer.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
  return answer;
}

/** The club plan, the credit and the points of the customers of a page. Never fails: each owner has a state. */
export async function standingOf(
  peers: CustomerStandingPeers,
  context: CallContext,
  accountIds: readonly Id<'Account'>[],
): Promise<Standing> {
  const [club, credit, points] = await Promise.all([
    ask(context, 'club', () => peers.club.adminBuyerPlans(context, accountIds)),
    ask(context, 'credit', () => peers.credit.adminCustomerCredits(context, accountIds)),
    ask(context, 'points', () => peers.points.adminCustomerPoints(context, accountIds)),
  ]);
  const programs = club.ok ? club.value.programs : [];
  const plansOf = new Map<string, CustomerPlanView[]>();
  for (const member of club.ok ? club.value.members : []) {
    const program = programs.find(({ id }) => id === member.programId);
    if (program === undefined) continue;
    const plan = program.plans.find(({ id }) => id === member.planId);
    const list = plansOf.get(member.accountId) ?? [];
    list.push({
      programId: program.id,
      plan: plan ?? null,
      paused: member.paused,
    });
    plansOf.set(member.accountId, list);
  }
  return {
    club: {
      state: club.ok
        ? programs.length === 0
          ? 'none'
          : 'shown'
        : club.error.code === 'access.denied'
          ? 'hidden'
          : 'unavailable',
      programs,
    },
    credit: credit.ok
      ? { state: 'shown', currency: credit.value.currency }
      : { state: stateOf(credit.error.code, WALLET_OFF), currency: null },
    points: { state: points.ok ? 'shown' : stateOf(points.error.code, POINTS_OFF) },
    of: (accountId) => ({
      clubs: club.ok && programs.length > 0 ? (plansOf.get(accountId) ?? []) : null,
      // An entry the owner left out is not known, so it is not zero.
      creditMinor: credit.ok
        ? (credit.value.availableMinor.get(accountId)?.toString() ?? null)
        : null,
      points: pointsOf(points.ok ? points.value.get(accountId) : undefined),
    }),
  };
}

const pointsOf = (
  held: { readonly available: bigint; readonly pending: bigint } | undefined,
): RowStanding['points'] =>
  held === undefined
    ? null
    : { available: held.available.toString(), pending: held.pending.toString() };

export type StandingFilterFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

const refused = (path: string, code: string): Result<never, StandingFilterFailure> =>
  err({ code: 'validation.failed', fields: [{ path, code }] });

const failureOf = (code: string): Result<never, StandingFilterFailure> =>
  err({ code: code === 'access.denied' ? 'access.denied' : 'access.unavailable' });

/** Only these accounts, within what the selector is narrowed to already. */
export function narrowTo(selector: CustomerSelector, ids: readonly string[]): CustomerSelector {
  if (selector.accountIds == null) return { ...selector, accountIds: ids };
  const keep = new Set(ids);
  return { ...selector, accountIds: selector.accountIds.filter((id) => keep.has(id)) };
}

/** All but these accounts, beside those it leaves out already. */
const without = (selector: CustomerSelector, ids: readonly string[]): CustomerSelector => ({
  ...selector,
  exceptAccountIds: [...(selector.exceptAccountIds ?? []), ...ids],
});

/**
 * The club, credit and points filters as the accounts their owners name, which the list reader matches.
 * Every read by a selector (the list, "select all matching", the export, a group's bulk change) goes
 * through this before its unit opens; the reader refuses a selector that did not. A filter needs the
 * owner's key, and one that matches more than {@link STANDING_FILTER_MAX} is refused as `too-broad`
 * instead of leaving customers out.
 */
export async function resolveStandingFilters(
  peers: CustomerStandingPeers,
  context: CallContext,
  selector: CustomerSelector,
): Promise<Result<CustomerSelector, StandingFilterFailure>> {
  const { club, credit, points } = selector;
  let resolved: CustomerSelector = { ...selector, club: null, credit: null, points: null };
  if (club != null) {
    const found = await ask(context, 'club', () =>
      peers.club.adminBuyersOnPlan(context, club as Id<'MembershipPlan'>, STANDING_FILTER_MAX),
    );
    if (!found.ok) return failureOf(found.error.code);
    if (found.value.more) return refused('filters.club', 'too-broad');
    resolved = narrowTo(resolved, found.value.accountIds);
  }
  if (credit != null) {
    const found = await ask(context, 'credit', () =>
      peers.credit.adminCustomersWithCredit(context, STANDING_FILTER_MAX),
    );
    if (!found.ok) {
      return found.error.code === WALLET_OFF
        ? refused('filters.credit', 'off')
        : failureOf(found.error.code);
    }
    if (found.value.more) return refused('filters.credit', 'too-broad');
    const ids = found.value.customerAccountIds;
    resolved = credit ? narrowTo(resolved, ids) : without(resolved, ids);
  }
  if (points != null) {
    const found = await ask(context, 'points', () =>
      peers.points.adminCustomersWithPoints(context, STANDING_FILTER_MAX),
    );
    if (!found.ok) {
      return found.error.code === POINTS_OFF
        ? refused('filters.points', 'off')
        : failureOf(found.error.code);
    }
    if (found.value.more) return refused('filters.points', 'too-broad');
    const ids = found.value.accountIds;
    resolved = points ? narrowTo(resolved, ids) : without(resolved, ids);
  }
  return ok(resolved);
}
