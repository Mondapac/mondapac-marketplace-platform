// Answers of `loyalty/seller/shop-points` (apps/api loyalty/presentation/shop-points.dto): the extra
// points this shop gives buyers and pays for. Amounts are minor units as digits, without tax.

export const SHOP_POINTS_PERMISSION = 'loyalty.own-shop-points.manage';
export const EXTRA_POINTS_HREF = '/extra-points';
export const SHOP_POINTS_PATH = 'loyalty/seller/shop-points';
/** The most products one shop can name. */
export const MAX_POINTS_PRODUCTS = 50;

export interface ShopPointsTerms {
  readonly version: number;
  /** Extra points for each whole unit of the currency; 0: none. */
  readonly perMajor: number;
  /** null: on everything the shop sells. */
  readonly productIds: readonly string[] | null;
  /** The price of 100 points the shop agreed to when it saved. */
  readonly pricePer100Minor: string;
  readonly currency: string;
}

export interface OwnShopPoints {
  readonly open: boolean;
  readonly maxPerMajor: number;
  /** For what is saved now. */
  readonly price: {
    readonly version: number;
    readonly pricePer100Minor: string;
    readonly currency: string;
  };
  /** The tax on top; null while closed. */
  readonly taxRateBps: number | null;
  readonly terms: ShopPointsTerms | null;
}

/** What `goods` whole units of the currency cost the shop, rounded half up as the server does. */
export function costOf(goods: number, perMajor: number, pricePer100Minor: string, taxBps: number) {
  const points = BigInt(goods) * BigInt(perMajor);
  const price = (points * BigInt(pricePer100Minor) + 50n) / 100n;
  const tax = (price * BigInt(taxBps) + 5000n) / 10_000n;
  return {
    points: Number(points),
    price: String(price),
    tax: String(tax),
    all: String(price + tax),
  };
}
