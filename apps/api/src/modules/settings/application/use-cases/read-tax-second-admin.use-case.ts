import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import { TAX_SECOND_ADMIN_CODE } from '../../domain/definitions';
import type { TaxSecondAdminRule } from '../../domain/tax-control';
import { readSettingValue } from '../settings-flow';
import type { ReadTaxControlsDependencies } from '../tax-control-reads';

/**
 * `settings.read-tax-second-admin`: whether a sensitive tax change needs a second admin and who counts
 * as one, for the module that owns the change, asked before its unit. On when it cannot be read.
 */
export class ReadTaxSecondAdmin extends UseCase<
  Record<string, never>,
  TaxSecondAdminRule,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-tax-second-admin',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReadTaxControlsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<TaxSecondAdminRule, AccessDenied>> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const value = await readSettingValue(this.deps.settings, context, TAX_SECOND_ADMIN_CODE);
    if (value === 'off') return ok({ required: false, admins: [] });
    return ok({ required: true, admins: (await this.deps.secondAdmins.settled(context)) ?? [] });
  }
}
