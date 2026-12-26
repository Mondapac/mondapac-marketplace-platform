import type { RewardMaker, RewardMakers } from '../application/ports/reward-makers';
import type { RewardKind } from '../domain/rewards';

/**
 * The makers of the rewards, one per kind. `LoyaltyModule` is a leaf and cannot import the modules
 * that own the rewards, so a binding module per kind adds its maker at start.
 */
export class LateBoundRewardMakers implements RewardMakers {
  readonly #makers = new Map<RewardKind, RewardMaker>();

  bind<K extends RewardKind>(kind: K, maker: RewardMaker<K>): void {
    if (this.#makers.has(kind)) throw new Error(`loyalty: ${kind} rewards have a maker already`);
    // Asked only for benefits of its own kind: `of` is called with the kind of the benefit.
    this.#makers.set(kind, maker as unknown as RewardMaker);
  }

  of(kind: RewardKind): RewardMaker | null {
    return this.#makers.get(kind) ?? null;
  }
}
