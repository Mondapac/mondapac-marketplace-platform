import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { eraseExpiredConnections, type ConnectionsDependencies } from '../connections';

/**
 * `settings.erase-expired-connections`: erases the drafts and the replaced keys whose time has
 * passed, for the system actor of the hourly job.
 */
export class EraseExpiredConnections extends UseCase<
  Record<string, never>,
  { readonly erased: number },
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.erase-expired-connections',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<ConnectionsDependencies, 'settings' | 'store'>,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<{ readonly erased: number }, never>> {
    return eraseExpiredConnections(this.deps, context);
  }
}
