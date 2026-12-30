import type { CallContext } from '@mondapac/shared-kernel';
import type { LegalTopic, LegalTopicGate } from '../../../platform/market-config/legal-topics';
import { readOpenTopics, type AdviserDependencies } from './adviser-answer-flow';

/**
 * {@link LegalTopicGate} on the recorded answers. Not a use case, like settings' seller sign-up
 * switch: `identity` asks it, and the authorization of every use case is built from `identity`. The
 * answer is a yes or no that any guest sees on the site. A fault is logged by the read and closes
 * the topic.
 */
export class AdviserLegalTopics implements LegalTopicGate {
  constructor(private readonly deps: Pick<AdviserDependencies, 'unitOfWork' | 'answers'>) {}

  async isOpen(context: CallContext, topic: LegalTopic): Promise<boolean> {
    const read = await readOpenTopics(this.deps, context, [topic]);
    return read.ok && read.value.has(topic);
  }
}
