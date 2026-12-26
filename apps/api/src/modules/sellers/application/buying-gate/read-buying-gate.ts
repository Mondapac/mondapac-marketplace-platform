import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  buyingClosedReason,
  registerDifferenceOf,
  type BuyingClosedReason,
  type RegisterDifference,
} from '../../domain/buying-gate';
import type {
  BuyingGatePolicy,
  BuyingGateReader,
  UnregisteredSellersTopic,
} from '../ports/buying-gate';

export interface BuyingGateDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly buyingGate: BuyingGateReader;
  readonly buyingGatePolicy: BuyingGatePolicy;
  readonly unregisteredTopic: UnregisteredSellersTopic;
  readonly clock: Clock;
}

export interface BuyingGateAnswer {
  readonly reason: BuyingClosedReason | null;
  /** What the seller is warned about; it closes nobody. */
  readonly difference: RegisterDifference | null;
}

/**
 * What the gate says of each seller, whether or not the Market enforces it: the caller asks the
 * policy. One read-only unit and one reading of the clock; the adviser's topic is asked before it,
 * because units do not nest. A seller the read does not name has no period. A fault throws.
 */
export async function readBuyingGate(
  deps: Omit<BuyingGateDependencies, 'buyingGatePolicy'>,
  context: CallContext,
  sellerIds: readonly Id<'Seller'>[],
): Promise<ReadonlyMap<Id<'Seller'>, BuyingGateAnswer>> {
  if (sellerIds.length === 0) return new Map();
  const { market } = context;
  const unregisteredMaySell = await deps.unregisteredTopic.isOpen(context);
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.buyingGate.factsAt(market, sellerIds, now)),
    { readOnly: true },
  );
  if (!read.ok) throw new Error('the buying gate read failed');
  return new Map(
    sellerIds.map((sellerId) => {
      const facts = read.value.get(sellerId) ?? null;
      return [
        sellerId,
        {
          reason: buyingClosedReason(facts, unregisteredMaySell),
          difference: registerDifferenceOf(facts, now),
        },
      ] as const;
    }),
  );
}
