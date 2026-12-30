import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  buyingClosedReason,
  registerDifferenceOf,
  type BuyingClosedReason,
  type BuyingGateRules,
  type RegisterDifference,
} from '../../domain/buying-gate';
import type {
  BuyingGatePolicy,
  BuyingGateReader,
  BuyingGateSwitch,
  UnregisteredSellersTopic,
} from '../ports/buying-gate';

export interface BuyingGateDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly buyingGate: BuyingGateReader;
  readonly buyingGatePolicy: BuyingGatePolicy;
  readonly unregisteredTopic: UnregisteredSellersTopic;
  readonly clock: Clock;
}

/** What the rules need from outside: the adviser's topic and the Market's rule. Asked outside a unit. */
export async function buyingGateRulesOf(
  deps: Pick<BuyingGateDependencies, 'unregisteredTopic'>,
  context: CallContext,
  { differenceCloses }: BuyingGateSwitch,
): Promise<BuyingGateRules> {
  return { unregisteredMaySell: await deps.unregisteredTopic.isOpen(context), differenceCloses };
}

export interface BuyingGateAnswer {
  readonly reason: BuyingClosedReason | null;
  /** What the seller is warned about while it is open. */
  readonly difference: RegisterDifference | null;
  /** Whether `difference` closes the seller at its deadline where the gate is enforced. */
  readonly differenceCloses: boolean;
}

/**
 * What the gate says of each seller, whether or not `rule` enforces it: the caller, who read it, looks
 * at that. One read-only unit and one reading of the clock; the adviser's topic is asked before it,
 * because units do not nest. A seller the read does not name has no period. A fault throws.
 */
export async function readBuyingGate(
  deps: Omit<BuyingGateDependencies, 'buyingGatePolicy'>,
  context: CallContext,
  sellerIds: readonly Id<'Seller'>[],
  rule: BuyingGateSwitch,
): Promise<ReadonlyMap<Id<'Seller'>, BuyingGateAnswer>> {
  if (sellerIds.length === 0) return new Map();
  const { market } = context;
  const rules = await buyingGateRulesOf(deps, context, rule);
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
          reason: buyingClosedReason(facts, now, rules),
          difference: registerDifferenceOf(facts, now),
          differenceCloses: rules.differenceCloses,
        },
      ] as const;
    }),
  );
}
