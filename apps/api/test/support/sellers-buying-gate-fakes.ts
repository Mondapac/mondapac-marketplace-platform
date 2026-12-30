import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  BuyingGatePolicy,
  BuyingGateReader,
  BuyingGateState,
  BuyingGateStateRepository,
  BuyingGateSwitch,
  UnregisteredSellersTopic,
} from '../../src/modules/sellers/application/ports/buying-gate';
import type { BuyingGateFacts } from '../../src/modules/sellers/domain/buying-gate';

// In-memory stand-ins of the ports of tax section PR 0.6. The PostgreSQL behaviour is covered by
// test/db/sellers-tax-registration.db-spec.ts.

/** Facts per Market and seller, the Market's switch and the adviser's topic, all settable. */
export class InMemoryBuyingGate
  implements BuyingGateReader, BuyingGatePolicy, UnregisteredSellersTopic
{
  readonly facts = new Map<string, BuyingGateFacts>();
  readonly reads: Id<'Seller'>[][] = [];
  on: boolean;
  /** The Market's rule: an overdue difference closes a settled seller. */
  closesForDifference = false;
  topicOpen = false;
  topicFails = false;
  fail = false;

  constructor(options: { readonly enforced: boolean }) {
    this.on = options.enforced;
  }

  set(market: MarketContext, sellerId: Id<'Seller'>, facts: BuyingGateFacts) {
    this.facts.set(`${market.marketId}|${sellerId}`, facts);
  }

  factsAt(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, BuyingGateFacts>> {
    this.reads.push([...sellerIds]);
    if (this.fail) return Promise.reject(new Error('read failed'));
    return Promise.resolve(
      new Map(
        sellerIds.flatMap((id) => {
          const found = this.facts.get(`${market.marketId}|${id}`);
          return found === undefined ? [] : [[id, found] as const];
        }),
      ),
    );
  }

  /** False: the rule cannot be read, and the last good answer is given. */
  fresh = true;

  read(): Promise<BuyingGateSwitch> {
    const { on, closesForDifference, fresh } = this;
    return Promise.resolve({ enforced: on, differenceCloses: closesForDifference, fresh });
  }

  /** `SellerTaxTopicsModule` binds the real reader at start; the fake keeps its own answer. */
  bind(): void {}

  isOpen(): Promise<boolean> {
    return this.topicFails
      ? Promise.reject(new Error('topic failed'))
      : Promise.resolve(this.topicOpen);
  }

  /** The three ports under the names the use cases take them by. */
  ports(): {
    readonly buyingGate: BuyingGateReader;
    readonly buyingGatePolicy: BuyingGatePolicy;
    readonly unregisteredTopic: UnregisteredSellersTopic;
  } {
    return { buyingGate: this, buyingGatePolicy: this, unregisteredTopic: this };
  }
}

export class InMemoryBuyingGateStates implements BuyingGateStateRepository {
  readonly approved = new Map<string, Id<'Seller'>[]>();
  readonly states = new Map<string, BuyingGateState & { readonly at: Temporal.Instant }>();
  /** Sellers whose write another run wins. */
  readonly raced = new Set<Id<'Seller'>>();
  readonly failing = new Set<Id<'Seller'>>();

  approvedAfter(market: MarketContext, after: Id<'Seller'> | null, limit: number) {
    return Promise.resolve(
      [...(this.approved.get(market.marketId) ?? [])]
        .sort()
        .filter((id) => after === null || id > after)
        .slice(0, limit),
    );
  }

  statesOf(market: MarketContext, sellerIds: readonly Id<'Seller'>[]) {
    return Promise.resolve(
      new Map(
        sellerIds.flatMap((id) => {
          const state = this.states.get(`${market.marketId}|${id}`);
          return state === undefined ? [] : [[id, state] as const];
        }),
      ),
    );
  }

  save(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    state: BuyingGateState,
    at: Temporal.Instant,
  ) {
    if (this.failing.has(sellerId)) return Promise.reject(new Error('write failed'));
    const key = `${market.marketId}|${sellerId}`;
    if (this.raced.has(sellerId) || (this.states.get(key)?.version ?? 0) !== state.version - 1) {
      return Promise.resolve(false);
    }
    this.states.set(key, { ...state, at });
    return Promise.resolve(true);
  }
}
