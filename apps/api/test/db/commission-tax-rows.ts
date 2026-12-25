import type { MarketContext } from '@mondapac/shared-kernel';
import type { Client } from 'pg';
import type { LedgerEntry } from '../../src/modules/commission-payouts/domain/ledger';

/**
 * Puts the tax rows of a commission into the seller ledger with plain SQL (ADR-0073 decision 11):
 * the readers are tested on real rows, while the application itself cannot write either kind.
 */
export async function insertCommissionTaxRows(
  sql: Client,
  market: MarketContext,
  rows: readonly LedgerEntry[],
): Promise<void> {
  for (const row of rows) {
    await sql.query(
      `INSERT INTO commission_payouts.ledger_entries (id, market_id, tenant_id, seller_id, order_id,
         seller_order_id, order_line_id, kind, amount, currency, rate_bps, base_amount, source_id,
         occurred_at, recorded_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        row.id,
        market.marketId,
        market.tenantId,
        row.sellerId,
        row.orderId,
        row.sellerOrderId,
        row.orderLineId,
        row.kind,
        row.amount.amount.toString(),
        row.amount.currency,
        row.rateBps,
        row.baseAmount?.toString() ?? null,
        row.sourceId,
        row.occurredAt.toString(),
        row.recordedAt.toString(),
      ],
    );
  }
}
