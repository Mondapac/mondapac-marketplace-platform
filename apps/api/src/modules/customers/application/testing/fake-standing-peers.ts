import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CustomerStandingPeers } from '../ports/customer-standing-peers';

/** memberships, wallet and loyalty as the Customers list asks them, in memory and by Market. */
export class FakeStandingPeers implements CustomerStandingPeers {
  /** `currency`: the wallet's, of the Market under test. */
  constructor(readonly currency: string) {}

  /** A refusal of each owner, or null while it answers. */
  readonly refuse = {
    club: null as string | null,
    credit: null as string | null,
    points: null as string | null,
  };
  /** Set: the owner throws instead of answering. */
  broken = false;
  programs: {
    id: string;
    name: string;
    status: 'on' | 'off';
    plans: { id: string; name: string }[];
  }[] = [];
  /** By `market:account`. */
  readonly plans = new Map<string, { programId: string; planId: string | null; paused: boolean }>();
  readonly credits = new Map<string, bigint>();
  readonly held = new Map<string, { available: bigint; pending: bigint }>();
  /** The owners say that more accounts match a filter than they may name. */
  more = false;
  /** How many customers each read named. */
  readonly asked: number[] = [];

  #inMarket<T>({ market }: CallContext, entries: ReadonlyMap<string, T>): [Id<'Account'>, T][] {
    const prefix = `${market.marketId}:`;
    return [...entries]
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, value]) => [key.slice(prefix.length) as Id<'Account'>, value]);
  }

  readonly club: CustomerStandingPeers['club'] = {
    adminBuyerPlans: (context, accountIds) => {
      if (this.broken) throw new Error('memberships is down');
      if (this.refuse.club !== null) return Promise.resolve(err({ code: this.refuse.club }));
      this.asked.push(accountIds.length);
      return Promise.resolve(
        ok({
          programs: this.programs,
          members: this.#inMarket(context, this.plans)
            .filter(([accountId]) => accountIds.includes(accountId))
            .map(([accountId, member]) => ({ accountId, ...member })),
        }),
      );
    },
    adminBuyersOnPlan: (context, planId) => {
      if (this.refuse.club !== null) return Promise.resolve(err({ code: this.refuse.club }));
      return Promise.resolve(
        ok({
          accountIds: this.#inMarket(context, this.plans)
            .filter(([, member]) => member.planId === planId)
            .map(([accountId]) => accountId),
          more: this.more,
        }),
      );
    },
  };

  readonly credit: CustomerStandingPeers['credit'] = {
    adminCustomerCredits: (context, accountIds) => {
      if (this.broken) return Promise.reject(new Error('wallet is down'));
      if (this.refuse.credit !== null) return Promise.resolve(err({ code: this.refuse.credit }));
      const held = new Map<string, bigint>(this.#inMarket(context, this.credits));
      return Promise.resolve(
        ok({
          currency: this.currency,
          availableMinor: new Map(accountIds.map((id) => [id, held.get(id) ?? 0n] as const)),
        }),
      );
    },
    adminCustomersWithCredit: (context) => {
      if (this.refuse.credit !== null) return Promise.resolve(err({ code: this.refuse.credit }));
      return Promise.resolve(
        ok({
          customerAccountIds: this.#inMarket(context, this.credits)
            .filter(([, minor]) => minor > 0n)
            .map(([accountId]) => accountId),
          more: this.more,
        }),
      );
    },
  };

  readonly points: CustomerStandingPeers['points'] = {
    adminCustomerPoints: (context, accountIds) => {
      if (this.broken) return Promise.reject(new Error('loyalty is down'));
      if (this.refuse.points !== null) return Promise.resolve(err({ code: this.refuse.points }));
      const held = new Map<string, { available: bigint; pending: bigint }>(
        this.#inMarket(context, this.held),
      );
      return Promise.resolve(
        ok(
          new Map(
            accountIds.map((id) => [id, held.get(id) ?? { available: 0n, pending: 0n }] as const),
          ),
        ),
      );
    },
    adminCustomersWithPoints: (context) => {
      if (this.refuse.points !== null) return Promise.resolve(err({ code: this.refuse.points }));
      return Promise.resolve(
        ok({
          accountIds: this.#inMarket(context, this.held)
            .filter(([, { available }]) => available > 0n)
            .map(([accountId]) => accountId),
          more: this.more,
        }),
      );
    },
  };
}
