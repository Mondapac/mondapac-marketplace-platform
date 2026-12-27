import { err, ok, type CallContext, type Result } from '@mondapac/shared-kernel';
import {
  ADVISER_TOPICS,
  type AdviserTopic,
  type AdviserTopicsFacade,
} from '../../src/modules/tax/contracts/adviser-topics.contract';

/** The tests' two Markets differ on purpose: in ZZ every topic is answered, in AU none is. */
export const taxAnsweredIn = (market: string): boolean => market === 'ZZ';

/**
 * The adviser topics of a test: change `open` or `down` while it runs. Without a list of its own each
 * Market has its own answers ({@link taxAnsweredIn}).
 */
export class FakeTaxTopics implements AdviserTopicsFacade {
  open: Set<AdviserTopic> | null;
  /** The service cannot be asked. */
  down = false;

  constructor(open?: readonly AdviserTopic[]) {
    this.open = open === undefined ? null : new Set(open);
  }

  openTopics(
    { market }: CallContext,
    topics: readonly AdviserTopic[],
  ): Promise<Result<ReadonlySet<AdviserTopic>, { readonly code: 'tax.unavailable' }>> {
    if (this.down) return Promise.resolve(err({ code: 'tax.unavailable' as const }));
    const open = this.open ?? new Set(taxAnsweredIn(market.marketId) ? ADVISER_TOPICS : []);
    return Promise.resolve(ok(new Set(topics.filter((topic) => open.has(topic)))));
  }
}
