import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AssistantDependencies } from '../assistant-dependencies';
import { purgeChangeSets } from '../change-set-flow';

/**
 * `assistant.purge-change-sets`: deletes the Market's change sets an hour after they expired, with
 * their rows (seller assistant design section 12: nothing of a price list outlives its set).
 * Rule `system`, run by the hourly job.
 */
export class PurgeChangeSets extends UseCase<
  Record<string, never>,
  { readonly purged: number },
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.purge-change-sets',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AssistantDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return purgeChangeSets(this.deps, context);
  }
}
