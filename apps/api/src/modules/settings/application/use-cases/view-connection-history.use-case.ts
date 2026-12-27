import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_CONNECTIONS_VIEW } from '../../contracts/permissions';
import {
  type ConnectionFailure,
  type ConnectionHistoryView,
  type ConnectionsDependencies,
  viewConnectionHistory,
} from '../connections';

export type { ConnectionHistoryView } from '../connections';

/** `settings.view-connection-history`: the last changes of one service, the newest first. */
export class ViewConnectionHistory extends UseCase<
  { readonly service?: unknown },
  readonly ConnectionHistoryView[],
  ConnectionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-connection-history',
    rule: { kind: 'permissions', allOf: [SETTINGS_CONNECTIONS_VIEW.key] },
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
  ): Promise<Result<readonly ConnectionHistoryView[], ConnectionFailure>> {
    return viewConnectionHistory(this.deps, context, input ?? {});
  }
}
