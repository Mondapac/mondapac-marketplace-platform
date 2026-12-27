import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, TimeSpan } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MAX_SELLING_SPANS_SELLERS, type SellingSpansMap } from '../../contracts/sellers.facade';
import { sellingSpans, type StoreBreakHistory } from '../../domain/selling-spans';
import type { SellersUnavailable } from '../draft/draft-support';
import type { SellerApprovedSpansSource } from '../ports/seller-approved-spans';
import { guarded } from '../store-settings/order-alerts';
import { parseSellerIds, type SellerIdsRefused } from '../summaries/read-seller-summaries';
import type { StoreSchedulesDependencies } from './store-schedules.use-case';

export interface SellingSpansInput {
  readonly sellerIds: readonly string[];
  readonly from: Temporal.Instant;
}

export type SellingSpansFailure = SellerIdsRefused | SellersUnavailable;

export interface SellingSpansDependencies extends StoreSchedulesDependencies {
  readonly approvedSpans: SellerApprovedSpansSource;
}

/** How many sellers one round reads: the bound of the repositories and of `identity`. */
const READ_BATCH = 100;

const NO_BREAKS: StoreBreakHistory = { pauses: [], closings: [], closedDates: [] };

/** `sellingSpansOf` for request actors: rule `anonymous`. Not exposed over HTTP. */
export class SellingSpans extends UseCase<SellingSpansInput, SellingSpansMap, SellingSpansFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.selling-spans',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellingSpansDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: SellingSpansInput,
  ): Promise<Result<SellingSpansMap, SellingSpansFailure>> {
    return sellingSpansFor(this.deps, context, input);
  }
}

/** The read of {@link SellingSpans}, shared with its system twin (the same answer). */
export async function sellingSpansFor(
  deps: SellingSpansDependencies,
  context: CallContext,
  input: SellingSpansInput,
): Promise<Result<SellingSpansMap, SellingSpansFailure>> {
  const ids = parseSellerIds(input?.sellerIds, MAX_SELLING_SPANS_SELLERS);
  if (!ids.ok) return ids;
  const from: unknown = input.from;
  if (!(from instanceof Temporal.Instant)) {
    return err({ code: 'validation.failed', fields: [{ path: 'from', code: 'type' }] });
  }
  const distinct = [...ids.value];
  if (distinct.length === 0) return ok(new Map());
  const { market } = context;
  return guarded(context, 'sellers.selling-spans.failed', async () => {
    const marketHours = await deps.marketHours.read(context);
    if (marketHours === null) return err({ code: 'sellers.unavailable' });
    const now = deps.clock.now();
    const answer = new Map<Id<'Seller'>, readonly TimeSpan[]>();
    for (let start = 0; start < distinct.length; start += READ_BATCH) {
      const batch = distinct.slice(start, start + READ_BATCH);
      const approved = await deps.approvedSpans.approvedSpansOf(context, batch, from);
      const known = batch.filter((id) => approved.has(id));
      if (known.length === 0) continue;
      const read = await deps.unitOfWork.run<null, never>(
        market,
        async () => {
          const zones = await deps.revisions.approvedZones(market, known);
          // Switched off, no order looks at a store's status (R18), so no store is on a break.
          const breaks = marketHours.enabled
            ? await deps.storeHours.breaksSince(market, known, from)
            : new Map<Id<'Seller'>, StoreBreakHistory>();
          for (const id of known) {
            const zone = zones.get(id)?.operatingTimezone;
            const history = breaks.get(id) ?? NO_BREAKS;
            if (zone === undefined || history === 'too-many') continue;
            try {
              answer.set(id, sellingSpans(approved.get(id)!, history, zone, from, now));
            } catch (error) {
              // A zone this server does not know: not known for that seller only.
              if (!(error instanceof RangeError)) throw error;
            }
          }
          return ok(null);
        },
        { readOnly: true },
      );
      if (!read.ok) return err({ code: 'sellers.unavailable' });
    }
    return ok(answer);
  });
}
