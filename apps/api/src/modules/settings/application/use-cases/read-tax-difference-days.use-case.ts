import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import { taxDifferenceDays, type ReadTaxControlsDependencies } from '../tax-control-reads';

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
    return taxDifferenceDays(this.deps, context);
  }
}
