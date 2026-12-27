import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext, Result } from '@mondapac/shared-kernel';
import { ShopPointsPriced, ShopPointsSet } from '../domain/audit';
import { moneyOfPoints } from '../domain/program-cost';
import {
  highestPriceFor,
  readShopTerms,
  type ShopPointsTerms,
  type ShopTermsInput,
} from '../domain/shop-points';
import { adminOf, shopOf } from './caller';
import type { ShopPointsSettings } from './ports/loyalty-policy';
import type { ShopPointsPrice } from './ports/shop-points.repository';
import { invalid, proofOf, spendProof } from './program-flow';
import { openShopPointsForRequest } from './shop-points';
import type { ShopPointsDependencies, ShopPointsFailure } from './shop-points-dependencies';

// What an admin and a shop set of the extra points shops pay for (marketing PR 6.8): the price of the
// points, and what each shop gives. Both are kept as versions that never change.

export interface PriceNow {
  /** 0: the Market's start price, before an admin set one. */
  readonly version: number;
  readonly pricePer100: bigint;
  readonly currency: string;
}

const priceNow = (row: ShopPointsPrice | null, settings: ShopPointsSettings): PriceNow =>
  row !== null && row.currency === settings.currency
    ? { version: row.version, pricePer100: row.pricePer100, currency: row.currency }
    : {
        version: row?.version ?? 0,
        pricePer100: settings.startPricePer100,
        currency: settings.currency,
      };

const wholeNumber = (raw: unknown): raw is number =>
  typeof raw === 'number' && Number.isInteger(raw) && raw >= 0;

export interface ShopPointsPriceView extends PriceNow {
  /** Whether shops can give extra points now. */
  readonly open: boolean;
  /** The highest price an admin can set: the most points a shop can give have to fit in its sale. */
  readonly maxPricePer100: bigint;
  /**
   * What 100 points give a buyer at most, by the best money reward that is on; null: no reward gives
   * money. Above the price, Mondapac pays the difference.
   */
  readonly worthPer100: bigint | null;
}

async function worthNow(deps: ShopPointsDependencies, market: MarketContext, currency: string) {
  const program = await deps.programs.inForce(market, deps.clock.now());
  return program === null || program.currency !== currency
    ? null
    : moneyOfPoints(program.rewards, 100n);
}

/** The price of 100 points for shops, beside what they are worth to a buyer (admin). */
export async function viewShopPointsPrice(
  deps: ShopPointsDependencies,
  context: CallContext,
): Promise<Result<ShopPointsPriceView, ShopPointsFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  const settings = deps.policy.shopPoints(market);
  if (settings === null) return err({ code: 'loyalty.unavailable' });
  const open = (await openShopPointsForRequest(deps, context)) !== null;
  return deps.unitOfWork.run<ShopPointsPriceView, ShopPointsFailure>(
    market,
    async () =>
      ok({
        ...priceNow(await deps.shopPoints.price(market), settings),
        open,
        maxPricePer100: highestPriceFor(settings.maxPerMajor, settings.currency),
        worthPer100: await worthNow(deps, market, settings.currency),
      }),
    { readOnly: true },
  );
}

/**
 * Sets the price, with a fresh two-step code. It is for what shops save from now on: one that gives
 * extra points already keeps the price it agreed to.
 */
export async function setShopPointsPrice(
  deps: ShopPointsDependencies,
  context: CallContext,
  input: { readonly pricePer100Minor?: unknown; readonly expectedVersion?: unknown },
): Promise<Result<PriceNow, ShopPointsFailure>> {
  const accountId = adminOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const { pricePer100Minor: price, expectedVersion } = input;
  if (!wholeNumber(expectedVersion)) return invalid([{ path: 'expectedVersion', code: 'value' }]);
  const { market } = context;
  const settings = deps.policy.shopPoints(market);
  if (settings === null) return err({ code: 'loyalty.unavailable' });
  const highest = highestPriceFor(settings.maxPerMajor, settings.currency);
  if (!wholeNumber(price) || price < 1 || BigInt(price) > highest) {
    return invalid([{ path: 'pricePer100Minor', code: 'range' }]);
  }
  return deps.unitOfWork.run<PriceNow, ShopPointsFailure>(market, async () => {
    const before = priceNow(await deps.shopPoints.price(market), settings);
    if (before.version !== expectedVersion) return err({ code: 'loyalty.shop-points-changed' });
    if (before.pricePer100 === BigInt(price)) return ok(before);
    const proof = await spendProof(deps, context);
    if (!proof.ok) return proof;
    const next: PriceNow = {
      version: before.version + 1,
      pricePer100: BigInt(price),
      currency: settings.currency,
    };
    const now = deps.clock.now();
    if (!(await deps.shopPoints.addPrice(market, { ...next, setAt: now, setBy: accountId }))) {
      return err({ code: 'loyalty.shop-points-changed' });
    }
    await deps.audit.record(
      context,
      ShopPointsPriced.entry('points-program', {
        before: { pricePer100Minor: Number(before.pricePer100) },
        after: { version: next.version, pricePer100Minor: price, ...proofOf(proof.value) },
      }),
    );
    return ok(next);
  });
}

export interface OwnShopPoints {
  /** Whether the shop can give extra points now; while it cannot, none are given. */
  readonly open: boolean;
  readonly maxPerMajor: number;
  /** The price of 100 points for what the shop saves now, without tax. */
  readonly price: PriceNow;
  /** The tax on top of the price; null while closed. */
  readonly taxRateBps: number | null;
  /** What the shop gives, with the price it agreed to; null: it never gave any. */
  readonly terms: ShopPointsTerms | null;
}

/** What the caller's shop gives, and what it costs (seller). */
export async function viewOwnShopPoints(
  deps: ShopPointsDependencies,
  context: CallContext,
): Promise<Result<OwnShopPoints, ShopPointsFailure>> {
  const own = shopOf(context);
  if (own === null) return err({ code: 'access.denied' });
  const { market } = context;
  const settings = deps.policy.shopPoints(market);
  if (settings === null) return err({ code: 'loyalty.unavailable' });
  const open = await openShopPointsForRequest(deps, context);
  return deps.unitOfWork.run<OwnShopPoints, ShopPointsFailure>(
    market,
    async () =>
      ok({
        open: open !== null,
        maxPerMajor: settings.maxPerMajor,
        price: priceNow(await deps.shopPoints.price(market), settings),
        taxRateBps: open?.taxRateBps ?? null,
        terms: await deps.shopPoints.terms(market, own.sellerId),
      }),
    { readOnly: true },
  );
}

const sameTerms = (
  a: ShopPointsTerms,
  b: Pick<ShopPointsTerms, 'perMajor' | 'productIds' | 'pricePer100'>,
) =>
  a.perMajor === b.perMajor &&
  a.pricePer100 === b.pricePer100 &&
  JSON.stringify(a.productIds) === JSON.stringify(b.productIds);

/**
 * Sets what the caller's shop gives on orders placed from now on, at the price it saw
 * (`pricePer100Minor`). Turning it off (0) works also while the program is closed.
 */
export async function setOwnShopPoints(
  deps: ShopPointsDependencies,
  context: CallContext,
  input: ShopTermsInput & {
    readonly pricePer100Minor?: unknown;
    readonly expectedVersion?: unknown;
  },
): Promise<Result<ShopPointsTerms, ShopPointsFailure>> {
  const own = shopOf(context);
  if (own === null) return err({ code: 'access.denied' });
  const { market } = context;
  const settings = deps.policy.shopPoints(market);
  if (settings === null) return err({ code: 'loyalty.unavailable' });
  const { expectedVersion, pricePer100Minor: agreed } = input;
  if (!wholeNumber(expectedVersion)) return invalid([{ path: 'expectedVersion', code: 'value' }]);
  if (!wholeNumber(agreed)) return invalid([{ path: 'pricePer100Minor', code: 'type' }]);
  const read = readShopTerms(input, settings.maxPerMajor);
  if ('issues' in read) return invalid(read.issues);
  if (read.value.perMajor > 0 && (await openShopPointsForRequest(deps, context)) === null) {
    return err({ code: 'loyalty.shop-points-closed' });
  }
  return deps.unitOfWork.run<ShopPointsTerms, ShopPointsFailure>(market, async () => {
    const before = await deps.shopPoints.terms(market, own.sellerId);
    if ((before?.version ?? 0) !== expectedVersion) {
      return err({ code: 'loyalty.shop-points-changed' });
    }
    const price = priceNow(await deps.shopPoints.price(market), settings);
    if (price.pricePer100 !== BigInt(agreed)) return err({ code: 'loyalty.shop-points-changed' });
    // The Market's most points can have gone up since the price was set.
    const { perMajor } = read.value;
    if (perMajor > 0 && price.pricePer100 > highestPriceFor(perMajor, price.currency)) {
      return invalid([{ path: 'perMajor', code: 'range' }]);
    }
    const wanted = { ...read.value, pricePer100: price.pricePer100 };
    if (before !== null && before.currency === price.currency && sameTerms(before, wanted)) {
      return ok(before);
    }
    const next: ShopPointsTerms = {
      ...wanted,
      sellerId: own.sellerId,
      version: expectedVersion + 1,
      currency: price.currency,
      setAt: deps.clock.now(),
      setBy: own.accountId,
    };
    if (!(await deps.shopPoints.addTerms(market, next))) {
      return err({ code: 'loyalty.shop-points-changed' });
    }
    await deps.audit.record(
      context,
      ShopPointsSet.entry(own.sellerId, {
        before: { perMajor: before?.perMajor ?? 0 },
        after: {
          version: next.version,
          perMajor: next.perMajor,
          products: next.productIds?.length ?? null,
          pricePer100Minor: agreed,
        },
      }),
    );
    return ok(next);
  });
}
