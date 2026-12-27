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
 * `settings.remove-connection`: switches a service off; the server's own value stays ignored. Needs
 * the two-step code given for this service and version (`settings.connections.change`). Refused in
 * acting-as.
 */
export class RemoveConnection extends UseCase<
  ConnectionCommandInput,
  ChangedConnection,
  ConnectionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.remove-connection',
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
    return runConnectionCommand(this.deps, context, 'remove', input ?? {});
  }
}
