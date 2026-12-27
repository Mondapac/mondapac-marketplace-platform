import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_CONNECTIONS_MANAGE } from '../../contracts/permissions';
import {
  type ConnectionFailure,
  type ConnectionsDependencies,
  draftConnection,
  type DraftConnectionInput,
  type DraftedConnection,
} from '../connections';

export type { DraftedConnection } from '../connections';

/**
 * `settings.draft-connection`: seals the values an admin entered and answers what the two-step code
 * is asked for. Nothing is in force yet. Refused in acting-as.
 */
export class DraftConnection extends UseCase<
  DraftConnectionInput,
  DraftedConnection,
  ConnectionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.draft-connection',
    rule: { kind: 'permissions', allOf: [SETTINGS_CONNECTIONS_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ConnectionsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: DraftConnectionInput,
  ): Promise<Result<DraftedConnection, ConnectionFailure>> {
    return draftConnection(this.deps, context, input ?? {});
  }
}
