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
 * `settings.confirm-connection-account`: an admin confirms that the key in force belongs to Mondapac's
 * own account at the provider (ADR-0080 decision 8); until then the service cannot use it. It switches
 * nothing on. Needs the two-step code given for this service and version
 * (`settings.connections.change`). Refused in acting-as.
 */
export class ConfirmConnectionAccount extends UseCase<
  ConnectionCommandInput,
  ChangedConnection,
  ConnectionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.confirm-connection-account',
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
    return runConnectionCommand(this.deps, context, 'confirm', input ?? {});
  }
}
