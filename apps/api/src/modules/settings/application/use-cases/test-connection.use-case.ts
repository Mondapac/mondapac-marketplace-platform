import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_CONNECTIONS_MANAGE } from '../../contracts/permissions';
import {
  testConnection,
  type ConnectionFailure,
  type ConnectionsDependencies,
  type TestedConnection,
} from '../connections';

export { CONNECTION_CHECK_OUTCOMES } from '../../../../platform/connections/connection-probe';

/**
 * `settings.test-connection`: asks the outside service whether it accepts the values in use, and keeps
 * the outcome for the page. Changes nothing, so it needs no two-step code. Refused in acting-as.
 */
export class TestConnection extends UseCase<
  { readonly service?: unknown },
  TestedConnection,
  ConnectionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.test-connection',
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
    input: { readonly service?: unknown },
  ): Promise<Result<TestedConnection, ConnectionFailure>> {
    return testConnection(this.deps, context, input ?? {});
  }
}
