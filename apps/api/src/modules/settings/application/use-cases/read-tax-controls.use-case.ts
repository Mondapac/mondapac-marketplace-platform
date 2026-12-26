import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import { TAX_DIFFERENCE_DAYS_CODE, TAX_SECOND_ADMIN_CODE } from '../../domain/definitions';
import type { TaxSecondAdminRule } from '../../domain/tax-control';
import type { SecondAdmins } from '../ports/second-admins';
import type { SettingsDependencies } from '../settings-dependencies';
import { readSettingValue } from '../settings-flow';

export interface ReadTaxControlsDependencies {
  readonly settings: SettingsDependencies;
  readonly secondAdmins: SecondAdmins;
}

const daysOf = async (
  { settings }: ReadTaxControlsDependencies,
  context: CallContext,
): Promise<Result<number, never>> =>
  ok(Number(await readSettingValue(settings, context, TAX_DIFFERENCE_DAYS_CODE)));

/**
 * `settings.read-tax-difference-days`: how many days a new difference with the register gets, for
 * `sellers` while an admin's own request writes one. An unreadable store or a value that is not allowed
 * is 0 (ADR-0073 decision 6.2).
 */
export class ReadTaxDifferenceDays extends UseCase<Record<string, never>, number, AccessDenied> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-tax-difference-days',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReadTaxControlsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<number, AccessDenied>> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    return daysOf(this.deps, context);
  }
}

/** The same read for the system actor of an event handler or a job. */
export class ReadTaxDifferenceDaysSystem extends UseCase<Record<string, never>, number, never> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-tax-difference-days-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReadTaxControlsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<number, never>> {
    return daysOf(this.deps, context);
  }
}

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
