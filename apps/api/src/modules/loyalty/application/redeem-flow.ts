import { Logger } from '@nestjs/common';
import { err, minorUnitExponent, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { leftInMonth, monthOf, myWays, ONCE_KINDS, waysOn, type MyWay } from '../domain/activities';
import { RewardRequested } from '../domain/events';
import { takePoints } from '../domain/ledger';
import { lastDayOf } from '../domain/points-life';
import { rateFor, type ProgramVersion } from '../domain/program-terms';
import {
  limitReached,
  limitsSince,
  newRedemption,
  triedTooOften,
  type Redemption,
} from '../domain/redemption';
import type { ShopPointsTerms } from '../domain/shop-points';
import { isUuid, type FieldIssue, type Reward } from '../domain/rewards';
import { customerOf } from './caller';
import type { NamedPlan } from './ports/buyer-plans';
import { lifeOf, writtenEnd } from './points-life-now';
import { openForRequest, type ProgramSettings } from './ports/loyalty-policy';
import type { RedeemDependencies, RedeemFailure } from './redemption-dependencies';
import { reasonOf } from './run-tally';
import { openShopPointsForRequest } from './shop-points';

// The buyer's side of turning points into a reward (marketing PR 6.3). It only takes the points and
// writes down what was promised; `make-reward.ts` makes the reward right after, as the system.

const logger = new Logger('LoyaltyRedeem');

/**
 * Which rewards could be made now, by reward id. Outside any unit: the owners answer in their own. One
 * that fails takes only its own rewards off.
 */
async function offeredAmong(
  deps: RedeemDependencies,
  context: CallContext,
  rewards: readonly Reward[],
): Promise<ReadonlySet<Reward['id']>> {
  const kinds = [...new Set(rewards.map(({ benefit }) => benefit.kind))];
  const offered = await Promise.all(
    kinds.map(async (kind) => {
      const maker = deps.makers.of(kind);
      if (maker === null) return [];
      const same = rewards.filter(({ benefit }) => benefit.kind === kind);
      const answers = await maker
        .offered(
          context,
          same.map(({ benefit }) => benefit),
        )
        .catch((error: unknown) => {
          const { correlationId, market } = context;
          logger.warn({
            msg: 'loyalty.offered-failed',
            kind,
            error: reasonOf(error),
            marketId: market.marketId,
            correlationId,
          });
          return [];
        });
      return same.filter((_, index) => answers[index] === true).map(({ id }) => id);
    }),
  );
  return new Set(offered.flat());
}

/** How many of a buyer's newest redemptions their page shows. */
const NEWEST = 5;

export type RewardStanding =
  'AVAILABLE' | 'NOT_ENOUGH_POINTS' | 'MONTH_LIMIT' | 'YEAR_LIMIT' | 'NOT_AVAILABLE';

/** What a buyer can do this month for more points. */
export interface MyActivities {
  /** The first day of the Market's month. */
  readonly month: string;
  /** The points the buyer can still get this month from all of them together. */
  readonly left: number;
  readonly ways: readonly MyWay[];
}

export interface MyPoints {
  /** What buyers call the points. */
  readonly name: string | null;
  readonly pending: bigint;
  /** Below zero after a refund of points that were used. */
  readonly available: bigint;
  /** What a request to redeem has to name; null before the program begins. */
  readonly programVersion: number | null;
  readonly currency: string | null;
  /** The rewards that are on, the cheapest first. */
  readonly rewards: readonly { readonly reward: Reward; readonly standing: RewardStanding }[];
  /** Points end after this many months without a purchase; null before the program begins. */
  readonly expiryMonths: number | null;
  /** The last day the usable points can be used, once that is near. */
  readonly endsOn: string | null;
  /** That day has passed: the points go within two days, unless an order of before still comes in. */
  readonly endIsOver: boolean;
  /** Points beside those of a purchase; null: none is on. */
  readonly activities: MyActivities | null;
  /** The newest first: how a buyer who lost the id of one finds where the points went. */
  readonly redemptions: readonly Redemption[];
  /** The plans the rewards and redemptions above name; one that is absent cannot be named. */
  readonly plans: readonly NamedPlan[];
}

function readInForce(
  deps: RedeemDependencies,
  market: MarketContext,
): Promise<Result<ProgramVersion | null, never>> {
  return deps.unitOfWork.run<ProgramVersion | null, never>(
    market,
    async () => ok(await deps.programs.inForce(market, deps.clock.now())),
    { readOnly: true },
  );
}

/** Inside a unit. */
async function myActivities(
  deps: RedeemDependencies,
  market: MarketContext,
  accountId: Id<'Account'>,
  terms: ProgramVersion['activities'],
  now: Temporal.Instant,
  buyer: {
    readonly timeZone: string;
    readonly hasOrdered: boolean;
    readonly hasReturned: boolean;
  },
): Promise<MyActivities | null> {
  if (terms === null || waysOn(terms).length === 0) return null;
  const month = monthOf(now, buyer.timeZone);
  const bought = await deps.points.partsOf(market, accountId, { orderId: null, month });
  const live = await deps.activities.live(market, accountId, month, ['once']);
  const givenInMonth = await deps.activities.givenIn(market, month);
  return {
    month,
    left: leftInMonth(terms, live, month),
    ways: myWays(terms, month, bought, live, { ...buyer, givenInMonth }),
  };
}

/** The buyer's points and what they can be turned into now. */
export async function viewMyPoints(
  deps: RedeemDependencies,
  context: CallContext,
): Promise<Result<MyPoints, RedeemFailure>> {
  const accountId = customerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const { market } = context;
  const settings = await openForRequest(deps, context);
  if (settings === null) return err({ code: 'loyalty.disabled' });
  const program = await readInForce(deps, market);
  if (!program.ok) return program;
  const version = program.value;
  const rewards = (version?.rewards ?? []).filter(({ on }) => on);
  const offered = await offeredAmong(deps, context, rewards);
  const terms = version?.activities ?? null;
  const kinds = waysOn(terms).map(({ kind }) => kind);
  const hasOrdered = kinds.includes('FIRST_ORDER') && (await deps.past.hasOrdered(context));
  const asksReturned = kinds.some((kind) => ONCE_KINDS.includes(kind));
  const hasReturned = asksReturned && (await deps.past.hasReturned(context));
  const read = await deps.unitOfWork.run<Omit<MyPoints, 'plans'>, never>(
    market,
    async () => {
      const now = deps.clock.now();
      const account = await deps.points.findAccount(market, accountId);
      const since = limitsSince(now, settings.timeZone);
      const taken = await deps.redemptions.takenSince(market, accountId, since);
      const { on } = await deps.redemptions.switchState(market);
      const available = account?.available ?? 0n;
      const life = await lifeOf(deps, market, settings);
      const endsAt = life && account && writtenEnd(account, life, now);
      const standingOf = (reward: Reward): RewardStanding => {
        if (!on || !offered.has(reward.id)) return 'NOT_AVAILABLE';
        const limit = limitReached(reward, taken, now, settings.timeZone);
        if (limit !== null) return `${limit}_LIMIT`;
        return available < BigInt(reward.points) ? 'NOT_ENOUGH_POINTS' : 'AVAILABLE';
      };
      return ok({
        name: (await deps.programs.name(market))?.name ?? null,
        pending: account?.pending ?? 0n,
        available,
        programVersion: version?.version ?? null,
        currency: version?.currency ?? null,
        rewards: [...rewards]
          .sort((a, b) => a.points - b.points)
          .map((reward) => ({ reward, standing: standingOf(reward) })),
        expiryMonths: version?.expiryMonths ?? null,
        endsOn: endsAt && lastDayOf(endsAt, settings.timeZone),
        endIsOver: endsAt !== null && Temporal.Instant.compare(endsAt, now) <= 0,
        activities: await myActivities(deps, market, accountId, terms, now, {
          timeZone: settings.timeZone,
          hasOrdered,
          hasReturned,
        }),
        redemptions: await deps.redemptions.newest(market, accountId, NEWEST),
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const shown = [...read.value.rewards.map(({ reward }) => reward), ...read.value.redemptions];
  const planIds = shown.flatMap(({ benefit }) => (benefit.kind === 'PLAN' ? [benefit.planId] : []));
  const plans = planIds.length === 0 ? [] : await deps.plans.named(context, [...new Set(planIds)]);
  // A plan memberships does not name to this buyer is not offered either: its terms would tell of it.
  // Where the points went is the buyer's own past, and stays.
  const known = new Set(plans.map(({ id }) => id));
  const rewardsShown = read.value.rewards.filter(
    ({ reward: { benefit } }) => benefit.kind !== 'PLAN' || known.has(benefit.planId),
  );
  return ok({ ...read.value, rewards: rewardsShown, plans });
}

export interface MyEarning {
  readonly name: string;
  readonly currency: string;
  /** A purchase of `goods` minor units gives `goods x rate / divisor` points, rounded down. */
  readonly divisor: bigint;
  /** This buyer's rate, by the amount of the whole order: the last row that is not above it. */
  readonly rates: readonly { readonly fromMinor: bigint; readonly rate: number }[];
  /**
   * Of the shops asked about, those that give extra points now: `perMajor` for each major unit, on
   * these products (null: on all the shop sells).
   */
  readonly shops: readonly Pick<ShopPointsTerms, 'sellerId' | 'perMajor' | 'productIds'>[];
}

/**
 * What a purchase would give the buyer now, for the product page and the cart. The order itself is
 * counted by `purchase-points.ts` when it is paid: less for a share paid with store credit, and nothing
 * for the buyer's own shop.
 */
export async function viewMyEarning(
  deps: RedeemDependencies,
  context: CallContext,
  input: { readonly shops?: unknown } = {},
): Promise<Result<MyEarning, RedeemFailure>> {
  const accountId = customerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const sellerIds = readShops(input.shops);
  if (sellerIds === null) {
    return err({ code: 'validation.failed', fields: [{ path: 'shops', code: 'format' }] });
  }
  const { market } = context;
  if ((await openForRequest(deps, context)) === null) return err({ code: 'loyalty.disabled' });
  const read = await deps.unitOfWork.run<
    { readonly version: ProgramVersion; readonly name: string },
    RedeemFailure
  >(
    market,
    async () => {
      const version = await deps.programs.inForce(market, deps.clock.now());
      const name = await deps.programs.name(market);
      // Before the program begins there is nothing to earn.
      return version === null || name === null
        ? err({ code: 'loyalty.disabled' })
        : ok({ version, name: name.name });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { version, name } = read.value;
  const shops = await shopsEarning(deps, context, sellerIds);
  const planId = await deps.plans.planNow(context, accountId);
  // Never the base rate as a guess: the buyer would be told a wrong number.
  if (planId === 'unknown') return err({ code: 'loyalty.unavailable' });
  return ok({
    name,
    currency: version.currency,
    divisor: 100n * 10n ** BigInt(minorUnitExponent(version.currency)),
    rates: version.rows
      .filter(({ on }) => on)
      .map(({ fromMinor }) => ({ fromMinor, rate: rateFor(version, fromMinor, planId) })),
    shops,
  });
}

/** The most shops asked about at once: a cart holds fewer. */
const MAX_SHOPS = 50;

/** The ids of a comma-separated list, or null when it is not one. */
function readShops(raw: unknown): readonly Id<'Seller'>[] | null {
  if (raw === undefined) return [];
  if (typeof raw !== 'string' || raw === '') return null;
  const parts = raw.split(',');
  if (parts.length > MAX_SHOPS) return null;
  const ids = parts.map((part) => parseId<'Seller'>(part));
  return ids.every((id) => id.ok) ? [...new Set(ids.map(({ value }) => value))] : null;
}

/** The extra points these shops give now. None while they cannot be told: they are extra. */
async function shopsEarning(
  deps: RedeemDependencies,
  context: CallContext,
  sellerIds: readonly Id<'Seller'>[],
): Promise<MyEarning['shops']> {
  const open = sellerIds.length === 0 ? null : await openShopPointsForRequest(deps, context);
  if (open === null) return [];
  const { market } = context;
  const read = await deps.unitOfWork.run<readonly ShopPointsTerms[], never>(
    market,
    async () => ok(await deps.shopPoints.termsAt(market, sellerIds, deps.clock.now())),
    { readOnly: true },
  );
  return read.ok
    ? read.value
        .filter(({ perMajor, currency }) => perMajor > 0 && currency === open.settings.currency)
        .map(({ sellerId, perMajor, productIds }) => ({
          sellerId,
          perMajor: Math.min(perMajor, open.settings.maxPerMajor),
          productIds,
        }))
    : [];
}

export interface RedeemInput {
  readonly rewardId?: unknown;
  readonly programVersion?: unknown;
  readonly requestKey?: unknown;
}

interface RedeemRequest {
  readonly accountId: Id<'Account'>;
  readonly rewardId: string;
  readonly programVersion: number;
  readonly requestKey: string;
}

function readRequest(
  accountId: Id<'Account'>,
  { rewardId, programVersion, requestKey }: RedeemInput,
): Result<RedeemRequest, RedeemFailure> {
  const fields: FieldIssue[] = [];
  if (!isUuid(rewardId)) fields.push({ path: 'rewardId', code: 'value' });
  if (!Number.isSafeInteger(programVersion) || (programVersion as number) < 1) {
    fields.push({ path: 'programVersion', code: 'value' });
  }
  if (!isUuid(requestKey)) fields.push({ path: 'requestKey', code: 'value' });
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  return ok({
    accountId,
    rewardId: rewardId as string,
    programVersion: programVersion as number,
    requestKey: requestKey as string,
  });
}

/**
 * Takes the points of a reward and asks for it to be made. The same request key answers the same
 * redemption, also when the program was switched off since. Limits, balance and points are looked at
 * and changed under the lock of the buyer's account, so two requests at once never pass together.
 */
export async function redeemPoints(
  deps: RedeemDependencies,
  context: CallContext,
  input: RedeemInput,
): Promise<Result<Redemption, RedeemFailure>> {
  const accountId = customerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const read = readRequest(accountId, input);
  if (!read.ok) return read;
  const request = read.value;
  const { market } = context;
  const program = await readInForce(deps, market);
  if (!program.ok) return program;
  const wanted = program.value?.rewards.filter(({ id }) => id === request.rewardId) ?? [];
  const offered = await offeredAmong(deps, context, wanted);
  const settings = await openForRequest(deps, context);
  return deps.unitOfWork.run<Redemption, RedeemFailure>(market, () =>
    redeemInUnit(deps, context, request, offered, settings),
  );
}

async function redeemInUnit(
  deps: RedeemDependencies,
  context: CallContext,
  { accountId, rewardId, programVersion, requestKey }: RedeemRequest,
  offered: ReadonlySet<Reward['id']>,
  settings: ProgramSettings | null,
): Promise<Result<Redemption, RedeemFailure>> {
  const { market } = context;
  const account = await deps.points.lockAccount(market, accountId, null);
  const now: Temporal.Instant = deps.clock.now();
  const before = await deps.redemptions.findByKey(market, accountId, requestKey);
  if (before !== null) {
    return before.rewardId === rewardId && before.programVersion === programVersion
      ? ok(before)
      : err({ code: 'idempotency.key-reused' });
  }
  if (settings === null) return err({ code: 'loyalty.disabled' });
  if (!(await deps.redemptions.switchState(market)).on) {
    return err({ code: 'loyalty.redemption-stopped' });
  }
  const version = await deps.programs.inForce(market, now);
  if (version === null || version.version !== programVersion) {
    return err({ code: 'loyalty.program-changed' });
  }
  const reward = version.rewards.find(({ id }) => id === rewardId);
  if (reward === undefined || !reward.on || !offered.has(reward.id)) {
    return err({ code: 'loyalty.reward-not-available' });
  }
  if (account === null || account.closedAt !== null || account.available < BigInt(reward.points)) {
    return err({ code: 'loyalty.not-enough-points' });
  }
  const since = limitsSince(now, settings.timeZone);
  const taken = await deps.redemptions.takenSince(market, accountId, since);
  const limit = limitReached(reward, taken, now, settings.timeZone);
  if (limit !== null) return err({ code: 'loyalty.limit-reached', limit });
  if (triedTooOften(taken, now)) return err({ code: 'loyalty.too-many-redemptions' });

  const own = { id: deps.ids.next<'LoyaltyRedemption'>(), accountId, requestKey };
  const redemption = newRedemption(own, version, reward, now);
  const movement = takePoints(account, redemption);
  await deps.redemptions.add(market, redemption);
  await deps.points.saveMovement(market, movement.account, movement.entries, now);
  await deps.outbox.append(context, [
    RewardRequested.record({
      aggregateId: redemption.id,
      aggregateVersion: 1,
      occurredAt: now,
      payload: { redemptionId: redemption.id },
    }),
  ]);
  return ok(redemption);
}

/** One redemption of the signed-in buyer, to see how it went. */
export async function viewMyRedemption(
  deps: RedeemDependencies,
  context: CallContext,
  input: { readonly redemptionId?: unknown },
): Promise<Result<Redemption, RedeemFailure>> {
  const accountId = customerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const id = input.redemptionId;
  if (!isUuid(id)) return err({ code: 'loyalty.redemption-not-found' });
  const { market } = context;
  return deps.unitOfWork.run<Redemption, RedeemFailure>(
    market,
    async () => {
      const found = await deps.redemptions.find(market, id as Redemption['id']);
      return found === null || found.accountId !== accountId
        ? err({ code: 'loyalty.redemption-not-found' })
        : ok(found);
    },
    { readOnly: true },
  );
}
