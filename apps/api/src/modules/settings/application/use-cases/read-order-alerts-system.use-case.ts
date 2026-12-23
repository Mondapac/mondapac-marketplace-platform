import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SettingsDependencies } from '../settings-dependencies';
import { readOrderAlerts, type OrderAlertsSettings } from './read-order-alerts.use-case';

/** `settings.read-order-alerts-system`: the same read for the system actor (phone notifications). */
export class ReadOrderAlertsSystem extends UseCase<
  Record<string, never>,
  OrderAlertsSettings,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-order-alerts-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<OrderAlertsSettings, never>> {
    return readOrderAlerts(this.deps, context);
  }
}
