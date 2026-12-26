import { err, ok, type CallContext, type Result } from '@mondapac/shared-kernel';
import {
  ADVISER_TOPICS,
  type AdviserTopic,
  type AdviserTopicsFacade,
} from '../../src/modules/tax/contracts/adviser-topics.contract';

/** The adviser topics of a test: change `open` or `down` while it runs. Starts with every topic open. */
export class FakeTaxTopics implements AdviserTopicsFacade {
  open: Set<AdviserTopic>;
  /** The service cannot be asked. */
  down = false;

  constructor(open: readonly AdviserTopic[] = ADVISER_TOPICS) {
    this.open = new Set(open);
  }

  openTopics(
    _context: CallContext,
    topics: readonly AdviserTopic[],
  ): Promise<Result<ReadonlySet<AdviserTopic>, { readonly code: 'tax.unavailable' }>> {
    if (this.down) return Promise.resolve(err({ code: 'tax.unavailable' as const }));
    return Promise.resolve(ok(new Set(topics.filter((topic) => this.open.has(topic)))));
  }
}
