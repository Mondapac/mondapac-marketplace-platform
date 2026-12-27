import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_CONNECTIONS_MANAGE } from '../../contracts/permissions';
import {
  type ChangedConnection,
  type ConnectionCommandInput,
  type ConnectionFailure,
  type ConnectionsDependencies,
  runConnectionCommand,
} from '../connections';

/**
 * `settings.mark-connection-leaked`: switches a service off and erases every stored set of it at
 * once. Needs the two-step code given for this service and version (`settings.connections.change`).
 * Refused in acting-as.
 */
export class MarkConnectionLeaked extends UseCase<
  ConnectionCommandInput,
  ChangedConnection,
  ConnectionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.mark-connection-leaked',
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
    input: ConnectionCommandInput,
  ): Promise<Result<ChangedConnection, ConnectionFailure>> {
    return runConnectionCommand(this.deps, context, 'leaked', input ?? {});
  }
}
