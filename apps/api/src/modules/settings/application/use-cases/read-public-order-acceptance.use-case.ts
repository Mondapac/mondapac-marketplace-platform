import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SettingsDependencies } from '../settings-dependencies';
import {
  readOrderAcceptance,
  type OrderAcceptanceSettings,
} from './read-order-acceptance.use-case';

/**
 * `settings.read-public-order-acceptance`: the same answer for checkout and its delivery options,
 * read as the buyer (owner decisions of 30 Nov 2026: offer only the choices the seller can accept
 * in time). Rule `anonymous`: the Market's acceptance timings are public, nothing private, like the
 * cart mode; the system actor keeps `ReadOrderAcceptance`.
 */
export class ReadPublicOrderAcceptance extends UseCase<
  Record<string, never>,
  OrderAcceptanceSettings,
  { readonly code: 'settings.unavailable' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-public-order-acceptance',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<OrderAcceptanceSettings, { readonly code: 'settings.unavailable' }>> {
    return readOrderAcceptance(this.deps, context);
  }
}
