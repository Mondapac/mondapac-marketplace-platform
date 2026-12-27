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
 * `settings.restore-connection`: brings back the set before the last change, within 24 hours of it.
 * Needs the two-step code given for this service and version (`settings.connections.change`).
 * Refused in acting-as.
 */
export class RestoreConnection extends UseCase<
  ConnectionCommandInput,
  ChangedConnection,
  ConnectionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.restore-connection',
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
    return runConnectionCommand(this.deps, context, 'restore', input ?? {});
  }
}
