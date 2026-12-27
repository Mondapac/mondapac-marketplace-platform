import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AdviserTopic } from '../../contracts/adviser-topics.contract';
import { readOpenTopics, type AdviserDependencies } from '../adviser-answer-flow';

/**
 * `tax.read-open-topics-for-system`: the system twin of `tax.read-open-topics`, for jobs and event
 * handlers. Not exposed over HTTP.
 */
export class ReadOpenTopicsForSystem extends UseCase<
  { readonly topics: readonly AdviserTopic[] },
  ReadonlySet<AdviserTopic>,
  { readonly code: 'tax.unavailable' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.read-open-topics-for-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdviserDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly topics: readonly AdviserTopic[] }) {
    return readOpenTopics(this.deps, context, input.topics);
  }
}
