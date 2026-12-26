import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ChangePart, ChangeReason, ChangesRequest } from '../../domain/changes-request';
import type { ChangeNoteCipher } from '../ports/change-note-cipher';

/**
 * A changes request as the Seller Owner and a reviewer read it (ADR-0071 decision 1.4). The texts are
 * in clear: the answer is `no-store` and no part of it reaches a log, an event or an audit row. Who
 * asked is not told.
 */
export interface ChangesRequestedView {
  readonly requestedAt: Temporal.Instant;
  readonly changes: readonly {
    readonly part: ChangePart;
    readonly reason: ChangeReason;
    readonly note: string | null;
  }[];
}

/** Opens the texts of a request, outside any unit. Null when the seller's key is destroyed. */
export async function openChangesRequest(
  cipher: ChangeNoteCipher,
  market: MarketContext,
  sellerId: Id<'Seller'>,
  request: ChangesRequest,
): Promise<ChangesRequestedView | null> {
  const changes: { part: ChangePart; reason: ChangeReason; note: string | null }[] = [];
  for (const { part, reason, note: sealed } of request.marks) {
    let note: string | null = null;
    if (sealed !== null) {
      const opened = await cipher.open(market, sellerId, sealed);
      if (!opened.ok) return null;
      note = opened.value;
    }
    changes.push({ part, reason, note });
  }
  return { requestedAt: request.requestedAt, changes };
}
