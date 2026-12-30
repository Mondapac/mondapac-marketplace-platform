import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import { admitAdminAction, type AdminActionRefusal } from '../admin-action-limits';
import { adminAccountOf } from '../customer-list-flow';
import type { CustomerManagementDependencies } from '../customer-management-dependencies';

type Failure = AccessDenied | AdminActionRefusal;

/**
 * `customers.count-personal-data-reveal` (accounting PR 3.1): one reveal of a customer's personal
 * data on a page of another module, in the same per-admin count and bulk alert as the customer
 * page's reveals. Rule `own-resources`: an admin counts only their own reveals.
 */
export class CountPersonalDataReveal extends UseCase<Record<string, never>, true, Failure> {
  static override readonly access: AccessDeclaration = {
    name: 'customers.count-personal-data-reveal',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustomerManagementDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<true, Failure>> {
    const me = isPlatformAdminActor(context.actor) ? adminAccountOf(context) : null;
    if (me === null) return err({ code: 'access.denied' });
    return admitAdminAction(
      this.deps,
      context,
      me,
      'pii-reveal',
      'customers.count-personal-data-reveal',
    );
  }
}
