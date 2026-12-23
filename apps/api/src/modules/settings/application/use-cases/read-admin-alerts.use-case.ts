import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  ADMIN_ALERTS_CODES,
  ADMIN_ALERTS_RINGS_CODE,
  ADMIN_ALERTS_URGENT_CODE,
  adminAlertKindsOf,
  findDefinition,
  type AdminAlertKind,
} from '../../domain/definitions';
import type { SettingsDependencies } from '../settings-dependencies';
import { readStoredSettings } from '../settings-flow';

export interface AdminAlertsSettings {
  readonly urgent: readonly AdminAlertKind[];
  /** How many times an urgent notice rings, a minute apart, until it is seen. */
  readonly rings: number;
}

/**
 * `settings.read-admin-alerts` (panel sound phase 1): which notices are urgent, for the admin panel's
 * bell. Every signed-in admin's panel needs it to ring, so no key; it names notice kinds only. An
 * unreadable store answers the launch list.
 */
export class ReadAdminAlerts extends UseCase<
  Record<string, never>,
  AdminAlertsSettings,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-admin-alerts',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<AdminAlertsSettings, { readonly code: 'access.denied' }>> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const stored = (await readStoredSettings(this.deps, context, ADMIN_ALERTS_CODES)) ?? {};
    const value = (code: string) => stored[code] ?? findDefinition(code)!.defaultValue;
    return ok({
      urgent: adminAlertKindsOf(value(ADMIN_ALERTS_URGENT_CODE)) ?? [],
      rings: Number(value(ADMIN_ALERTS_RINGS_CODE)),
    });
  }
}
