import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  PRICE_WRITE_LIMITS,
  writeRateVerdict,
  type WriteRateLimit,
} from '../domain/write-rate-limits';
import type { WriteRateCounterRepository } from './ports/write-rate-counter.repository';

export interface WriteAllowanceDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly counters: WriteRateCounterRepository;
  readonly clock: Clock;
}

/** The refusal of a seller account past its price-write cap. */
export type WriteThrottled = {
  readonly code: 'request.throttled';
  readonly retryAfterSeconds: number;
};

/**
 * The per-account cap on price writes: counts one attempt of the seller account in a unit of its
 * own, before the Offer lookup and the write unit (the count must commit even when the write is
 * refused, so scanning other sellers' Offers is limited too). The verdict is read outside the
 * unit, so a refused attempt keeps its count. `weight` counts that many attempts at once (the
 * regular-price preview counts one per line).
 */
export async function reserveWriteAllowance(
  deps: WriteAllowanceDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  limits: readonly WriteRateLimit[] = PRICE_WRITE_LIMITS,
  weight = 1,
): Promise<Result<true, WriteThrottled>> {
  const { market } = context;
  const now = deps.clock.now();
  const reserved = await deps.unitOfWork.run(market, async () =>
    ok(await deps.counters.reserve(market, accountId, limits, now, weight)),
  );
  // A failed unit throws out of here, so a store fault is never a pass.
  if (!reserved.ok) throw new Error('pricing write allowance: the counter unit failed');
  const verdict = writeRateVerdict(limits, reserved.value, now);
  return verdict.allowed
    ? ok(true)
    : err({ code: 'request.throttled', retryAfterSeconds: verdict.retryAfterSeconds });
}

/**
 * The key of a per-SELLER counter: the counter rows keep it in the `actor_account_id` column (a
 * plain uuid, no foreign key), and the seller kinds never meet an account id.
 */
export function sellerCounterKey(sellerId: Id<'Seller'>): Id<'Account'> {
  return sellerId as unknown as Id<'Account'>;
}
