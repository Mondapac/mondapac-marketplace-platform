import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { TaxReportPeriod } from '../../domain/definitions';
import { taxReportPeriod, type ReadTaxControlsDependencies } from '../tax-control-reads';

/**
 * `settings.read-tax-report-period`: the period a tax report opens on, for `reporting` while an admin
 * opens one. An unreadable store or a value that is not allowed is the default.
 */
export class ReadTaxReportPeriod extends UseCase<
  Record<string, never>,
  TaxReportPeriod,
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-tax-report-period',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReadTaxControlsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<TaxReportPeriod, AccessDenied>> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    return taxReportPeriod(this.deps, context);
  }
}
