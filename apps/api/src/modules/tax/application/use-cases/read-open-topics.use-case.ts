import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AdviserTopic } from '../../contracts/adviser-topics.contract';
import { readOpenTopics, type AdviserDependencies } from '../adviser-answer-flow';

/**
 * `tax.read-open-topics`: which adviser topics are open, for the modules that act on them. Rule
 * `anonymous` (a guest's cart asks through promotions): the answer is a yes or no per topic, never the
 * adviser, the answer or the letter. Not exposed over HTTP.
 */
export class ReadOpenTopics extends UseCase<
  { readonly topics: readonly AdviserTopic[] },
  ReadonlySet<AdviserTopic>,
  { readonly code: 'tax.unavailable' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.read-open-topics',
    rule: { kind: 'anonymous' },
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
