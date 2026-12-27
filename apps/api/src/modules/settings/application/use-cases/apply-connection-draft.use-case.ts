import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_CONNECTIONS_MANAGE } from '../../contracts/permissions';
import {
  applyConnectionDraft,
  type ChangedConnection,
  type ConnectionFailure,
  type ConnectionsDependencies,
} from '../connections';

/**
 * `settings.apply-connection-draft`: puts a draft in force with the two-step code given for it
 * (`settings.connections.change`), for the admin who entered it. Refused in acting-as.
 */
export class ApplyConnectionDraft extends UseCase<
  { readonly draftId?: unknown },
  ChangedConnection,
  ConnectionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.apply-connection-draft',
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
    input: { readonly draftId?: unknown },
  ): Promise<Result<ChangedConnection, ConnectionFailure>> {
    return applyConnectionDraft(this.deps, context, input ?? {});
  }
}
