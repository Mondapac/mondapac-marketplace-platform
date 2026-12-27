// The tax a refund reverses (tax design 4.8, ADR-0007 decision 11), worked out from the values
// frozen on the order only: never from a current price or rate. Pure; no clock, no read.

/**
 * A line's frozen tax split into one share per unit: equal shares, and the remainder one minor
 * unit at a time to the earlier units (largest remainder with equal weights, ties to the earlier
 * unit; `UnitShareAllocator`). The share of the k-th refunded unit depends on the snapshot alone,
 * so partial refunds need no stored split and refunding every unit reverses exactly the line tax.
 *
 * `paid`: what the buyer paid for the line when that holds the tax, spread as `floor(paid × k /
 * quantity)` over its first k units; null when the tax is on top. Where a unit would get more tax than
 * money (goods of a few cents), the rest moves on to the next units, so no part of a refund holds more
 * tax than money. It still ends at exactly the line tax, for every `tax` up to `paid`.
 */
export function unitShares(
  tax: bigint,
  quantity: number,
  from: number,
  units: number,
  paid: bigint | null,
): bigint {
  const equal = (first: number, count: number) => equalShares(tax, quantity, first, count);
  // The dearest tax share still fits in the cheapest unit: true for all but a few cents of goods.
  if (paid === null || equal(0, 1) <= paid / BigInt(quantity)) return equal(from, units);
  const moneyOf = (count: number) => (paid * BigInt(count)) / BigInt(quantity);
  let reached = 0n;
  let before = 0n;
  for (let unit = 1; unit <= from + units; unit += 1) {
    const most = reached + moneyOf(unit) - moneyOf(unit - 1);
    const wanted = equal(0, unit);
    reached = wanted < most ? wanted : most;
    if (unit === from) before = reached;
  }
  return reached - before;
}

function equalShares(tax: bigint, quantity: number, from: number, units: number): bigint {
  const count = BigInt(quantity);
  const base = tax / count;
  const remainder = Number(tax % count);
  // Units at positions [from, from + units) that receive one extra minor unit.
  const extra = Math.max(0, Math.min(from + units, remainder) - from);
  return base * BigInt(units) + BigInt(extra);
}

/** `round(a / b)` with halves rounded up, for a ≥ 0 and b > 0. */
function divideHalfUp(a: bigint, b: bigint): bigint {
  return (a * 2n + b) / (b * 2n);
}

/**
 * The tax of an amount-based part of a charge (the flat shipping fee; `CumulativeAmountAllocator`):
 * `round(tax × after / gross) − round(tax × before / gross)`, where `before` and `after` are the
 * cumulative refunded gross of the charge before and after this refund. It telescopes, so
 * refunding the whole charge in any number of parts reverses exactly its tax.
 */
export function cumulativeShare(tax: bigint, gross: bigint, before: bigint, after: bigint): bigint {
  if (gross === 0n) return 0n;
  return divideHalfUp(tax * after, gross) - divideHalfUp(tax * before, gross);
}
