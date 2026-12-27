import { err, type CallContext } from '@mondapac/shared-kernel';
import type { ReadOpenTopics } from '../application/use-cases/read-open-topics.use-case';
import type { ReadOpenTopicsForSystem } from '../application/use-cases/read-open-topics-for-system.use-case';
import type { AdviserTopic, AdviserTopicsFacade } from '../contracts/adviser-topics.contract';

/** Passes the caller's `CallContext` unchanged to the use case of its kind, so the gate runs. */
export class AdviserTopicsFacadeImplementation implements AdviserTopicsFacade {
  constructor(
    private readonly read: ReadOpenTopics,
    private readonly readForSystem: ReadOpenTopicsForSystem,
  ) {}

  async openTopics(context: CallContext, topics: readonly AdviserTopic[]) {
    const useCase = context.actor.kind === 'system' ? this.readForSystem : this.read;
    const answer = await useCase.execute(context, { topics });
    // An actor no rule admits learns nothing: a fault to its caller, never an open topic.
    return answer.ok ? answer : err({ code: 'tax.unavailable' } as const);
  }
}
