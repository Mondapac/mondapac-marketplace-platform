import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type {
  CommissionRate,
  CommissionRateMap,
  OfferCommissionRate,
  OwnCommissionPreview,
} from '../contracts/commission-payouts.facade';
import {
  categoriesInUse,
  withDifference,
  type CategoryDifferences,
  type CategoryPath,
} from '../domain/category-difference';
import { nextOfferDifferenceStart, offerDifferenceAt } from '../domain/offer-category';
import {
  commissionTaxWords,
  exclusiveRateBps,
  lineCommission,
  exclusiveWindowOpen,
} from '../domain/commission';
import { nextStartAfter, valueAt, type DatedValue } from '../domain/market-commission';
import { usableRewards } from '../domain/commission-reward';
import type { CommissionPayoutsDependencies } from './commission-payouts-dependencies';
import { isActingAs } from './step-up';
import type { RecordedRequest } from '../../system-requests';

// Reads of the commission rates (COM-01, COM-02): the general rate and the rates of single sellers
// are dated values (ADR-0077). An order carries the rate of the moment it is placed: ordering freezes
// it on each line. How an admin changes one seller's rate is in seller-setting-flow.ts.

/** What the system read of several rates can refuse. */
export type RatesFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  | { readonly code: 'commission-payouts.rate-unavailable' };

const MAX_IDS = 100;

export const requestRef = (
  request: RecordedRequest | null,
): Pick<RecordedRequest, 'id' | 'number'> | null =>
  request === null ? null : { id: request.id, number: request.number };

export const sellerIdOf = (value: unknown): Id<'Seller'> | null => {
  const parsed = typeof value === 'string' ? parseId<'Seller'>(value) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
};

const isAdmin = (context: CallContext): boolean =>
  context.actor.kind === 'authenticated' && context.actor.population === 'admin';

/** The Market's general rate in force at `now`, inside the open unit; null when the Market has none. */
async function generalRateAt(
  deps: Pick<CommissionPayoutsDependencies, 'marketCommission'>,
  context: CallContext,
  now: Temporal.Instant,
): Promise<number | null> {
  const commission = await deps.marketCommission.read(context.market);
  return commission === null ? null : valueAt(commission.generalRate, now);
}

/**
 * The general rate for an admin's screen in another module (tax's "Try an amount", the cost checks
 * of promotions and marketing), which declares its own permission.
 */
export async function readGeneralRate(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
): Promise<Result<number, RatesFailure>> {
  if (!isAdmin(context) || isActingAs(context)) return err({ code: 'access.denied' });
  return deps.unitOfWork.run<number, RatesFailure>(
    context.market,
    async () => {
      const rateBps = await generalRateAt(deps, context, deps.clock.now());
      return rateBps === null ? err({ code: 'commission-payouts.rate-unavailable' }) : ok(rateBps);
    },
    { readOnly: true },
  );
}

/** The rate a seller has of its own at an instant; null: the general rate holds. */
export const ownRateAt = (
  versions: readonly DatedValue<number | null>[] | undefined,
  at: Temporal.Instant,
): number | null => (versions === undefined ? null : valueAt(versions, at));

/** The buyer's exclusive seller from the wire: null when absent, undefined when malformed. */
function exclusiveOf(
  value: unknown,
): { readonly sellerId: Id<'Seller'>; readonly since: Temporal.Instant } | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object') return undefined;
  const { sellerId, since } = value as { sellerId?: unknown; since?: unknown };
  const id = sellerIdOf(sellerId);
  if (id === null || !(since instanceof Temporal.Instant)) return undefined;
  return { sellerId: id, since };
}

/** One seller of the cart as it came in: null when malformed. */
function sellerOffersOf(
  value: unknown,
): { readonly sellerId: Id<'Seller'>; readonly offerIds: readonly Id<'Offer'>[] } | null {
  if (typeof value !== 'object' || value === null) return null;
  const { sellerId, offerIds } = value as { sellerId?: unknown; offerIds?: unknown };
  const id = sellerIdOf(sellerId);
  if (id === null || !Array.isArray(offerIds)) return null;
  const ids: Id<'Offer'>[] = [];
  for (const offerId of offerIds as readonly unknown[]) {
    const found = offerIdOf(offerId);
    if (found === null) return null;
    ids.push(found);
  }
  return { sellerId: id, offerIds: ids };
}

const offerIdOf = (value: unknown): Id<'Offer'> | null => {
  const parsed = typeof value === 'string' ? parseId<'Offer'>(value) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
};

type OfferPaths = ReadonlyMap<Id<'Offer'>, CategoryPath>;

/**
 * The categories of these Offers, asked before the unit because catalog opens its own. Null while no
 * category has a difference: then nothing is asked, and catalog cannot stop a checkout. Throws when catalog
 * cannot answer.
 */
async function offerPaths(
  deps: Pick<
    CommissionPayoutsDependencies,
    'unitOfWork' | 'marketCommission' | 'categories' | 'clock'
  >,
  context: CallContext,
  offerIds: readonly Id<'Offer'>[],
): Promise<OfferPaths | null> {
  if (offerIds.length === 0) return null;
  const used = await deps.unitOfWork.run<boolean, never>(
    context.market,
    async () =>
      ok(
        categoriesInUse(await deps.marketCommission.differences(context.market), deps.clock.now()),
      ),
    { readOnly: true },
  );
  if (!used.ok || !used.value) return null;
  return deps.categories.pathsOf(context, offerIds);
}

/**
 * The path of one Offer as the unit needs it: an empty one while no category has a difference. Undefined
 * when it is needed and not known (no published category, or the first difference came in between).
 */
const pathOf = (
  differences: CategoryDifferences,
  paths: OfferPaths | null,
  offerId: Id<'Offer'>,
  now: Temporal.Instant,
): CategoryPath | undefined => (categoriesInUse(differences, now) ? paths?.get(offerId) : []);

/** The system read behind the facade: the rates in force for the Offers of up to 100 distinct sellers. */
export async function readCommissionRates(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  input: { readonly sellers: unknown; readonly exclusive?: unknown },
): Promise<Result<CommissionRateMap, RatesFailure>> {
  // Only checkout calls this, as the signed-in customer; every other actor is refused.
  const caller = context.actor;
  if (caller.kind !== 'authenticated' || caller.population !== 'customer') {
    return err({ code: 'access.denied' });
  }
  const raw = input?.sellers;
  if (!Array.isArray(raw) || raw.length > MAX_IDS) {
    return err({ code: 'validation.failed', fields: [{ path: 'sellers', code: 'range' }] });
  }
  const offersOf = new Map<Id<'Seller'>, Set<Id<'Offer'>>>();
  for (const value of raw) {
    const asked = sellerOffersOf(value);
    if (asked === null) {
      return err({ code: 'validation.failed', fields: [{ path: 'sellers', code: 'format' }] });
    }
    const offers = offersOf.get(asked.sellerId) ?? new Set();
    for (const offerId of asked.offerIds) offers.add(offerId);
    offersOf.set(asked.sellerId, offers);
  }
  const ids = [...offersOf.keys()];
  const exclusive = exclusiveOf(input?.exclusive);
  if (exclusive === undefined) {
    return err({ code: 'validation.failed', fields: [{ path: 'exclusive', code: 'format' }] });
  }
  const settings = deps.policy.settings(context.market);
  if (settings === null) return err({ code: 'commission-payouts.rate-unavailable' });
  // Without the answer the normal rate counts: a fault never keeps a buyer from paying.
  const rewardsOpen = await deps.policy.rewardsOpen(context).catch(() => false);
  let paths: OfferPaths | null;
  try {
    paths = await offerPaths(
      deps,
      context,
      [...offersOf.values()].flatMap((offers) => [...offers]),
    );
  } catch (error) {
    return unreadable(context, error);
  }
  return deps.unitOfWork.run<CommissionRateMap, RatesFailure>(
    context.market,
    async () => {
      const now = deps.clock.now();
      const commission = await deps.marketCommission.read(context.market);
      if (commission === null) return err({ code: 'commission-payouts.rate-unavailable' });
      const differences = await deps.marketCommission.differences(context.market);
      const generalRateBps = valueAt(commission.generalRate, now);
      // The lower rate applies to the exclusive seller's lines only, while its window is open. The rule
      // is the one of the day the customer joined, whatever it is now (ADR-0077 decision 3).
      const rule = exclusive === null ? null : valueAt(commission.exclusiveRule, exclusive.since);
      const lowered =
        exclusive !== null && rule !== null && exclusiveWindowOpen(exclusive.since, now, rule)
          ? { sellerId: exclusive.sellerId, rule }
          : null;
      // An Offer that was moved pays no more than its seller was told of (`category-move-flow.ts`).
      const kept = await deps.offerCategories.of(context.market, [...(paths?.keys() ?? [])]);
      const own = await deps.sellerSettings.ratesOf(context.market, ids);
      const live = rewardsOpen ? await deps.rewards.liveOf(context.market, ids, now) : [];
      const rates = new Map<Id<'Seller'>, CommissionRate>();
      for (const [id, offerIds] of offersOf) {
        const ownRates = own.get(id) ?? [];
        const ownRate = ownRateAt(own.get(id), now);
        const rule = lowered?.sellerId === id ? lowered.rule : null;
        const starts = [nextStartAfter(ownRates, now)];
        const offers = new Map<Id<'Offer'>, OfferCommissionRate>();
        if (ownRate === null) starts.push(nextStartAfter(commission.generalRate, now));
        for (const offerId of offerIds) {
          let categoryDifferenceBps: number | null = null;
          // While its own rate holds, neither the general one nor a category touches the seller.
          if (ownRate === null) {
            const path = pathOf(differences, paths, offerId, now);
            if (path === undefined) return unreadable(context, new Error('no-category'));
            const told = kept.get(offerId);
            categoryDifferenceBps = offerDifferenceAt(differences, path, told, now);
            starts.push(nextOfferDifferenceStart(differences, path, told, now));
          }
          const inForce = ownRate ?? withDifference(generalRateBps, categoryDifferenceBps);
          const rateBps = rule === null ? inForce : exclusiveRateBps(inForce, rule);
          offers.set(offerId, {
            ...{ rateBps, standardRateBps: inForce, categoryDifferenceBps },
            reason: rateBps < inForce ? 'exclusive' : 'standard',
          });
        }
        const validUntil = earliest(starts);
        const rewards = usableRewards(
          live.filter((reward) => reward.sellerId === id),
          now,
        );
        rates.set(id, {
          offers,
          source: ownRate === null ? 'market' : 'seller',
          ...(validUntil === null ? {} : { validUntil }),
          ...(rewards.length === 0 ? {} : { rewards }),
        });
      }
      return ok(rates);
    },
    { readOnly: true },
  );
}

const earliest = (starts: readonly (Temporal.Instant | null)[]): Temporal.Instant | null =>
  starts.reduce(
    (first, at) =>
      first === null || (at !== null && Temporal.Instant.compare(at, first) < 0) ? at : first,
    null,
  );

const logger = new Logger('CommissionRates');

/** A category that cannot be read refuses the rate: the general one could be too much or too little. */
function unreadable(context: CallContext, error: unknown) {
  logger.error({
    msg: 'commission-payouts.categories-unreadable',
    error: error instanceof Error ? error.message : 'unknown',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return err({ code: 'commission-payouts.rate-unavailable' as const });
}

const MAX_PREVIEW_AMOUNT = 10n ** 12n;
const MAX_PREVIEW_AMOUNTS = 100;

/**
 * The highest tax rate a preview accepts: the tax module's own limit (`MAX_RATE_BPS` in
 * `tax/domain/strategy.ts`, 50 %), copied so commission-payouts does not import tax.
 */
const MAX_TAX_RATE_BPS = 5000;

/**
 * The commission the signed-in seller would pay on each amount, and its tax as an order placed now would
 * freeze it (ADR-0073 decision 7): one reading for all. The seller is the session's, never a
 * request field: a seller sees only its own rate. An acting-as session is refused. Reuses the
 * ledger's own rule (`lineCommission`), so the number is the one the ledger posts for a line of that
 * amount at that tax rate. The difference of the category of `offerId` counts as at checkout. `taxRateBps` is required: the line's own rate, which the caller looked
 * up on the server (the Offer's tax category under the strategy in force). A preview never falls
 * back to the provisional rate; only the ledger does, for lines placed before rates were frozen.
 */
export async function ownCommissionsOn(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  input: {
    readonly amounts?: unknown;
    readonly taxInclusive?: unknown;
    readonly taxRateBps?: unknown;
    /** The seller's Offer the amounts are for; null: an estimate without a category. */
    readonly offerId?: unknown;
  },
): Promise<Result<readonly OwnCommissionPreview[], RatesFailure>> {
  const actor = context.actor;
  if (actor.kind !== 'authenticated' || actor.population !== 'seller' || isActingAs(context)) {
    return err({ code: 'access.denied' });
  }
  const sellerId = sellerIdOf(actor.sellerId);
  if (sellerId === null) return err({ code: 'access.denied' });
  const fields: { path: string; code: string }[] = [];
  const amounts: readonly unknown[] = Array.isArray(input?.amounts) ? input.amounts : [];
  const isAmount = (amount: unknown): amount is bigint =>
    typeof amount === 'bigint' && amount >= 0n && amount <= MAX_PREVIEW_AMOUNT;
  if (amounts.length < 1 || amounts.length > MAX_PREVIEW_AMOUNTS || !amounts.every(isAmount)) {
    fields.push({ path: 'amounts', code: 'range' });
  }
  if (typeof input?.taxInclusive !== 'boolean') fields.push({ path: 'taxInclusive', code: 'type' });
  const taxBps = input?.taxRateBps;
  const taxOk =
    typeof taxBps === 'number' &&
    Number.isInteger(taxBps) &&
    taxBps >= 0 &&
    taxBps <= MAX_TAX_RATE_BPS;
  if (!taxOk) fields.push({ path: 'taxRateBps', code: 'range' });
  const offerId = input?.offerId === null ? null : offerIdOf(input?.offerId);
  if (offerId === null && input?.offerId !== null) fields.push({ path: 'offerId', code: 'format' });
  if (fields.length > 0 || typeof taxBps !== 'number')
    return err({ code: 'validation.failed', fields });
  // Read before the unit: `tax` opens its own. A fault shows no figure, never one without the tax.
  const terms = await deps.commissionTax.termsInForce(context);
  if (terms === 'unavailable') return err({ code: 'commission-payouts.rate-unavailable' });
  let paths: OfferPaths | null;
  try {
    paths = await offerPaths(deps, context, offerId === null ? [] : [offerId]);
  } catch (error) {
    return unreadable(context, error);
  }
  return deps.unitOfWork.run<readonly OwnCommissionPreview[], RatesFailure>(
    context.market,
    async () => {
      // One instant for both rates, as at checkout.
      const now = deps.clock.now();
      const marketRateBps = await generalRateAt(deps, context, now);
      if (marketRateBps === null) return err({ code: 'commission-payouts.rate-unavailable' });
      const own = await deps.sellerSettings.ratesOf(context.market, [sellerId]);
      const ownRate = ownRateAt(own.get(sellerId), now);
      let differenceBps: number | null = null;
      if (ownRate === null && offerId !== null) {
        const differences = await deps.marketCommission.differences(context.market);
        const path = pathOf(differences, paths, offerId, now);
        if (path === undefined) return unreadable(context, new Error('no-category'));
        const kept = await deps.offerCategories.of(context.market, [offerId]);
        differenceBps = offerDifferenceAt(differences, path, kept.get(offerId), now);
      }
      const rateBps = ownRate ?? withDifference(marketRateBps, differenceBps);
      return ok(
        amounts.filter(isAmount).map((amount): OwnCommissionPreview => {
          const line = lineCommission({
            amount,
            taxInclusive: input.taxInclusive === true,
            taxBps,
            rateBps,
          });
          const { commission, tax } =
            terms === null
              ? { commission: line.commission, tax: 0n }
              : deps.commissionTax.split(terms, line.commission);
          return {
            rateBps,
            source: ownRate === null ? 'market' : 'seller',
            taxRateBps: taxBps,
            commissionBase: line.base,
            commission,
            ...commissionTaxWords(terms),
            commissionTax: tax,
            sellerReceives: amount - commission - tax,
          };
        }),
      );
    },
    { readOnly: true },
  );
}
