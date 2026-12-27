import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { SellerPointsEntry } from '../contracts/commission-payouts.facade';
import { totalsOf, type LedgerEntry, type LedgerKind } from '../domain/ledger';
import type { CommissionPayoutsDependencies } from './commission-payouts-dependencies';
import type { LedgerFailure } from './ledger-flow';

// What a seller pays the platform for the extra points it gave a buyer (ADR-0078): a debit on the
// seller order the points came with, with its tax as a row of its own.

/** The highest tax rate the ledger takes, as its CHECK. */
const MAX_TAX_RATE_BPS = 5000;

/** Rounded half up, as the tax on the commission (ADR-0073 decision 7). */
const taxOn = (amount: bigint, rateBps: number) => (amount * BigInt(rateBps) + 5000n) / 10_000n;

function issuesOf(entry: SellerPointsEntry, currency: string) {
  const fields: { path: string; code: string }[] = [];
  for (const path of ['entryId', 'orderId', 'sellerOrderId', 'sellerId'] as const) {
    const value: unknown = entry?.[path];
    if (typeof value !== 'string' || !parseId(value).ok) fields.push({ path, code: 'format' });
  }
  if (entry?.kind !== 'charge' && entry?.kind !== 'return') {
    fields.push({ path: 'kind', code: 'value' });
  }
  if (typeof entry?.amount !== 'bigint' || entry.amount <= 0n) {
    fields.push({ path: 'amount', code: 'range' });
  }
  if (entry?.currency !== currency) fields.push({ path: 'currency', code: 'value' });
  const rate: unknown = entry?.taxRateBps;
  if (!Number.isInteger(rate) || (rate as number) < 0 || (rate as number) > MAX_TAX_RATE_BPS) {
    fields.push({ path: 'taxRateBps', code: 'range' });
  }
  if (!(entry?.at instanceof Temporal.Instant)) fields.push({ path: 'at', code: 'type' });
  return fields;
}

/**
 * Writes one charge or one return, with its tax, in one unit under the seller's cursor lock, so two of
 * them cannot both pass the bound. What a return gives back of the tax keeps the whole right: after
 * it, the tax is that of what is left of the charge.
 */
export async function recordSellerPoints(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  entry: SellerPointsEntry,
): Promise<Result<'recorded' | 'already-recorded', LedgerFailure>> {
  const settings = deps.policy.settings(context.market);
  if (settings === null) return err({ code: 'commission-payouts.rate-unavailable' });
  const fields = issuesOf(entry, settings.currency);
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  const { entryId, sellerId, orderId, sellerOrderId, amount, currency, taxRateBps } = entry;
  const { market } = context;
  const charge = entry.kind === 'charge';
  return deps.unitOfWork.run<'recorded' | 'already-recorded', LedgerFailure>(market, async () => {
    await deps.cursors.lock(market, sellerId);
    const rows = await deps.ledger.listSellerOrder(market, sellerOrderId);
    if (rows.some(({ sourceId }) => sourceId === entryId)) return ok('already-recorded' as const);
    const sums: Partial<Record<LedgerKind, bigint>> = {};
    for (const row of rows) sums[row.kind] = (sums[row.kind] ?? 0n) + row.amount.amount;
    const { sales, sellerPoints, sellerPointsTax } = totalsOf(sums);
    if (
      rows.length === 0 ||
      rows.some((row) => row.sellerId !== sellerId || row.orderId !== orderId) ||
      (charge ? sums['seller-points'] !== undefined || amount > sales : amount > sellerPoints)
    ) {
      return err({ code: 'commission-payouts.ledger-inconsistent' } as const);
    }
    const tax = charge
      ? taxOn(amount, taxRateBps)
      : sellerPointsTax - taxOn(sellerPoints - amount, taxRateBps);
    const row = (kind: LedgerKind, value: bigint, rated: boolean): LedgerEntry => ({
      id: deps.ids.next<'LedgerEntry'>(),
      sellerId,
      orderId,
      sellerOrderId,
      orderLineId: null,
      kind,
      amount: money(value, currency),
      rateBps: rated ? taxRateBps : null,
      baseAmount: rated ? amount : null,
      sourceId: entryId,
      occurredAt: entry.at,
      recordedAt: deps.clock.now(),
    });
    await deps.ledger.append(market, [
      row(charge ? 'seller-points' : 'refund-seller-points', amount, false),
      ...(tax > 0n
        ? [row(charge ? 'seller-points-tax' : 'refund-seller-points-tax', tax, true)]
        : []),
    ]);
    return ok('recorded' as const);
  });
}
