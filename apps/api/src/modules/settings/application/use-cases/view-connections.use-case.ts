import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_CONNECTIONS_VIEW } from '../../contracts/permissions';
import {
  type ConnectionsDependencies,
  type ConnectionsView,
  viewConnections,
} from '../connections';
import type { SettingsFailure } from '../settings-flow';

export type { ConnectionsView } from '../connections';

/**
 * `settings.view-connections`: the Connections page. The declared services, where the values in use
 * come from, the last four characters the service allows, and the step-up subject of each action.
 * Never a value.
 */
export class ViewConnections extends UseCase<
  Record<string, never>,
  ConnectionsView,
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-connections',
    rule: { kind: 'permissions', allOf: [SETTINGS_CONNECTIONS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ConnectionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<ConnectionsView, SettingsFailure>> {
    return viewConnections(this.deps, context);
  }
}
