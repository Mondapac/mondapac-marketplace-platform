import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { InStockSpansMap } from '../../contracts/inventory.facade';
import type { StockSpansReader } from '../ports/stock-spans.reader';
import {
  parseSellUnitKeys,
  type AvailabilityFailure,
  type AvailabilityInput,
} from './read-availability';

export interface InStockSpansInput extends AvailabilityInput {
  readonly from: Temporal.Instant;
}

export interface InStockSpansDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly stockSpans: StockSpansReader;
}

/** The read shared by the pair of `inStockSpans`: checked whole, then one read-only unit. */
export async function readInStockSpans(
  deps: InStockSpansDependencies,
  context: CallContext,
  input: InStockSpansInput,
): Promise<Result<InStockSpansMap, AvailabilityFailure>> {
  const keys = parseSellUnitKeys(input?.keys);
  if (!keys.ok) return keys;
  const from: unknown = input.from;
  if (!(from instanceof Temporal.Instant)) {
    return err({ code: 'validation.failed', fields: [{ path: 'from', code: 'type' }] });
  }
  if (keys.value.size === 0) return ok(new Map());
  const requested = [...keys.value.values()];
  return deps.unitOfWork.run<InStockSpansMap, AvailabilityFailure>(
    context.market,
    async () => ok(await deps.stockSpans.read(context.market, requested, from)),
    { readOnly: true },
  );
}
