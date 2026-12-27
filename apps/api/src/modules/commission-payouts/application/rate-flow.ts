import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type {
  CommissionRate,
  CommissionRateMap,
  OwnCommissionPreview,
} from '../contracts/commission-payouts.facade';
import { CommissionRateCleared, CommissionRateSet } from '../domain/audit';
import {
  commissionTaxWords,
  exclusiveRateBps,
  lineCommission,
  exclusiveWindowOpen,
  parseRateBps,
} from '../domain/commission';
import { nextStartAfter, valueAt } from '../domain/market-commission';
import { usableRewards } from '../domain/commission-reward';
import type { CommissionPayoutsDependencies } from './commission-payouts-dependencies';
import { isActingAs, spendStepUp, type StepUpFailure } from './step-up';
import { COMMISSION_PAYOUTS_RATE_EDIT } from '../contracts/permissions';
import type { RecordedRequest, RecordFailure } from '../../system-requests';
import { COMMISSION_RATE_SUBJECT_KIND, MONEY_REVIEW_AREA } from './money-review';

// Commission rates (COM-01, COM-02): the Market rate is a dated value (ADR-0077); an admin may set a
// separate rate for one seller, or remove it to put the seller back on the Market rate. Each
// change is audited with the old value and applies to orders placed after it (ordering freezes
// the rate on each order line at checkout).

export type RateFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  | { readonly code: 'commission-payouts.seller-not-found' }
  /** Removing a seller rate that does not exist. */
  | { readonly code: 'commission-payouts.rate-not-set' }
  | { readonly code: 'commission-payouts.rate-unavailable' }
  | { readonly code: 'commission-payouts.unavailable' }
  | StepUpFailure
  | RecordFailure;

/** What the system read of several rates can refuse. */
export type RatesFailure = Extract<
  RateFailure,
  { code: 'access.denied' | 'validation.failed' | 'commission-payouts.rate-unavailable' }
>;

export interface RateView extends Omit<CommissionRate, 'reason' | 'standardRateBps'> {
  readonly sellerId: Id<'Seller'>;
  /** The Market rate, so a screen can show what the seller would be on without its own rate. */
  readonly marketRateBps: number;
}

/** A change's answer: the rate and the System requests review it opened (null when none). */
export interface RateChangeView extends RateView {
  readonly request: Pick<RecordedRequest, 'id' | 'number'> | null;
}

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

const invalidSeller = (): RateFailure => ({
  code: 'validation.failed',
  fields: [{ path: 'sellerId', code: 'format' }],
});

/** The Market's general rate in force now, inside the open unit; null when the Market has none. */
async function generalRateNow(
  deps: Pick<CommissionPayoutsDependencies, 'marketCommission' | 'clock'>,
  context: CallContext,
): Promise<number | null> {
  const commission = await deps.marketCommission.read(context.market);
  return commission === null ? null : valueAt(commission.generalRate, deps.clock.now());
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
      const rateBps = await generalRateNow(deps, context);
      return rateBps === null ? err({ code: 'commission-payouts.rate-unavailable' }) : ok(rateBps);
    },
    { readOnly: true },
  );
}

/** An admin reads one seller's rate in force and the Market rate. */
export async function viewCommissionRate(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  input: { readonly sellerId: unknown },
): Promise<Result<RateView, RateFailure>> {
  if (!isAdmin(context)) return err({ code: 'access.denied' });
  const sellerId = sellerIdOf(input?.sellerId);
  if (sellerId === null) return err(invalidSeller());
  return deps.unitOfWork.run<RateView, RateFailure>(
    context.market,
    async () => {
      const marketRateBps = await generalRateNow(deps, context);
      if (marketRateBps === null) return err({ code: 'commission-payouts.rate-unavailable' });
      const own = await deps.rates.find(context.market, sellerId);
      return ok({
        sellerId,
        rateBps: own?.rateBps ?? marketRateBps,
        source: own === null ? 'market' : 'seller',
        marketRateBps,
      });
    },
    { readOnly: true },
  );
}

/** An admin sets a separate rate for an existing seller of the Market. */
export async function setCommissionRate(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  input: { readonly sellerId: unknown; readonly rateBps: unknown; readonly note?: unknown },
): Promise<Result<RateChangeView, RateFailure>> {
  const actor = context.actor;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
    return err({ code: 'access.denied' });
  }
  const fields: { path: string; code: string }[] = [];
  const sellerId = sellerIdOf(input?.sellerId);
  if (sellerId === null) fields.push({ path: 'sellerId', code: 'format' });
  const rate = parseRateBps(input?.rateBps);
  if (!rate.ok) fields.push({ path: rate.error.path, code: 'range' });
  if (sellerId === null || !rate.ok) return err({ code: 'validation.failed', fields });
  if (deps.policy.settings(context.market) === null) {
    return err({ code: 'commission-payouts.rate-unavailable' });
  }

  const known = await deps.sellers.exists(context, sellerId);
  if (known === 'unavailable') return err({ code: 'commission-payouts.unavailable' });
  if (!known) return err({ code: 'commission-payouts.seller-not-found' });

  const now = deps.clock.now();
  return deps.unitOfWork.run<RateChangeView, RateFailure>(context.market, async () => {
    const marketRateBps = await generalRateNow(deps, context);
    if (marketRateBps === null) return err({ code: 'commission-payouts.rate-unavailable' });
    const before = await deps.rates.findForUpdate(context.market, sellerId);
    const spent = await spendStepUp(deps, context, COMMISSION_PAYOUTS_RATE_EDIT.key);
    if (!spent.ok) return err(spent.error);
    await deps.rates.save(context.market, {
      sellerId,
      rateBps: rate.value,
      updatedAt: now,
      updatedBy: actor.accountId,
    });
    await deps.audit.record(
      context,
      CommissionRateSet.entry(sellerId, {
        before: { rateBps: before?.rateBps ?? null },
        after: {
          rateBps: rate.value,
          marketRateBps,
          belowMarketRate: rate.value < marketRateBps,
        },
      }),
    );
    const review = await deps.review.openReview(context, {
      area: MONEY_REVIEW_AREA,
      subjectKind: COMMISSION_RATE_SUBJECT_KIND,
      subjectRef: sellerId,
      before: { rateBps: before?.rateBps ?? null },
      after: { rateBps: rate.value },
      note: input.note,
      // Money is always high risk, whatever the area's policy says (Hassan, PR #913).
      risk: 'high',
    });
    if (!review.ok) return err(review.error);
    return ok({
      sellerId,
      rateBps: rate.value,
      source: 'seller',
      marketRateBps,
      request: requestRef(review.value),
    });
  });
}

/** An admin removes a seller's own rate: the seller is back on the Market rate. */
export async function clearCommissionRate(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  input: { readonly sellerId: unknown; readonly note?: unknown },
): Promise<Result<RateChangeView, RateFailure>> {
  if (!isAdmin(context)) return err({ code: 'access.denied' });
  const sellerId = sellerIdOf(input?.sellerId);
  if (sellerId === null) return err(invalidSeller());
  return deps.unitOfWork.run<RateChangeView, RateFailure>(context.market, async () => {
    const marketRateBps = await generalRateNow(deps, context);
    if (marketRateBps === null) return err({ code: 'commission-payouts.rate-unavailable' });
    const before = await deps.rates.findForUpdate(context.market, sellerId);
    if (before === null || !(await deps.rates.remove(context.market, sellerId))) {
      return err({ code: 'commission-payouts.rate-not-set' } as const);
    }
    const spent = await spendStepUp(deps, context, COMMISSION_PAYOUTS_RATE_EDIT.key);
    if (!spent.ok) return err(spent.error);
    await deps.audit.record(
      context,
      CommissionRateCleared.entry(sellerId, {
        before: { rateBps: before.rateBps },
        after: { marketRateBps },
      }),
    );
    const review = await deps.review.openReview(context, {
      area: MONEY_REVIEW_AREA,
      subjectKind: COMMISSION_RATE_SUBJECT_KIND,
      subjectRef: sellerId,
      before: { rateBps: before.rateBps },
      after: { rateBps: null },
      note: input.note,
      // Money is always high risk, whatever the area's policy says (Hassan, PR #913).
      risk: 'high',
    });
    if (!review.ok) return err(review.error);
    return ok({
      sellerId,
      rateBps: marketRateBps,
      source: 'market',
      marketRateBps,
      request: requestRef(review.value),
    });
  });
}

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

/** The system read behind the facade: the rate in force for up to 100 distinct sellers. */
export async function readCommissionRates(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  input: { readonly sellerIds: unknown; readonly exclusive?: unknown },
): Promise<Result<CommissionRateMap, RatesFailure>> {
  // Only checkout calls this, as the signed-in customer; every other actor is refused.
  const caller = context.actor;
  if (caller.kind !== 'authenticated' || caller.population !== 'customer') {
    return err({ code: 'access.denied' });
  }
  const raw = input?.sellerIds;
  if (!Array.isArray(raw) || raw.length > MAX_IDS) {
    return err({ code: 'validation.failed', fields: [{ path: 'sellerIds', code: 'range' }] });
  }
  const ids: Id<'Seller'>[] = [];
  for (const value of raw) {
    const id = sellerIdOf(value);
    if (id === null) {
      return err({ code: 'validation.failed', fields: [{ path: 'sellerIds', code: 'format' }] });
    }
    if (!ids.includes(id)) ids.push(id);
  }
  const exclusive = exclusiveOf(input?.exclusive);
  if (exclusive === undefined) {
    return err({ code: 'validation.failed', fields: [{ path: 'exclusive', code: 'format' }] });
  }
  const settings = deps.policy.settings(context.market);
  if (settings === null) return err({ code: 'commission-payouts.rate-unavailable' });
  // Without the answer the normal rate counts: a fault never keeps a buyer from paying.
  const rewardsOpen = await deps.policy.rewardsOpen(context).catch(() => false);
  return deps.unitOfWork.run<CommissionRateMap, RatesFailure>(
    context.market,
    async () => {
      const now = deps.clock.now();
      const commission = await deps.marketCommission.read(context.market);
      if (commission === null) return err({ code: 'commission-payouts.rate-unavailable' });
      const generalRateBps = valueAt(commission.generalRate, now);
      const validUntil = nextStartAfter(commission.generalRate, now);
      // The lower rate applies to the exclusive seller's lines only, while its window is open. The rule
      // is the one of the day the customer joined, whatever it is now (ADR-0077 decision 3).
      const rule = exclusive === null ? null : valueAt(commission.exclusiveRule, exclusive.since);
      const lowered =
        exclusive !== null && rule !== null && exclusiveWindowOpen(exclusive.since, now, rule)
          ? { sellerId: exclusive.sellerId, rule }
          : null;
      const own = ids.length === 0 ? [] : await deps.rates.findMany(context.market, ids);
      const bySeller = new Map(own.map((row) => [row.sellerId, row.rateBps]));
      const live = rewardsOpen ? await deps.rewards.liveOf(context.market, ids, now) : [];
      return ok(
        new Map(
          ids.map((id): [Id<'Seller'>, CommissionRate] => {
            const ownRate = bySeller.get(id);
            const source = ownRate === undefined ? 'market' : 'seller';
            const inForce = ownRate ?? generalRateBps;
            const rateBps =
              lowered !== null && lowered.sellerId === id
                ? exclusiveRateBps(inForce, lowered.rule)
                : inForce;
            const rewards = usableRewards(
              live.filter((reward) => reward.sellerId === id),
              now,
            );
            return [
              id,
              {
                rateBps,
                standardRateBps: inForce,
                source,
                reason: rateBps < inForce ? 'exclusive' : 'standard',
                ...(source === 'market' && validUntil !== null ? { validUntil } : {}),
                ...(rewards.length === 0 ? {} : { rewards }),
              },
            ];
          }),
        ),
      );
    },
    { readOnly: true },
  );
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
 * amount at that tax rate. `taxRateBps` is required: the line's own rate, which the caller looked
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
  if (fields.length > 0 || typeof taxBps !== 'number')
    return err({ code: 'validation.failed', fields });
  // Read before the unit: `tax` opens its own. A fault shows no figure, never one without the tax.
  const terms = await deps.commissionTax.termsInForce(context);
  if (terms === 'unavailable') return err({ code: 'commission-payouts.rate-unavailable' });
  return deps.unitOfWork.run<readonly OwnCommissionPreview[], RatesFailure>(
    context.market,
    async () => {
      const marketRateBps = await generalRateNow(deps, context);
      if (marketRateBps === null) return err({ code: 'commission-payouts.rate-unavailable' });
      const [row] = await deps.rates.findMany(context.market, [sellerId]);
      const rateBps = row?.rateBps ?? marketRateBps;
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
            source: row === undefined ? 'market' : 'seller',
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
