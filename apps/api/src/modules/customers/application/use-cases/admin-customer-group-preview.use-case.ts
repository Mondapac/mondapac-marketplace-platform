import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CUSTOMERS_CUSTOMER_VIEW, CUSTOMERS_GROUPS_MANAGE } from '../../contracts/permissions';
import type { CustomerManagementDependencies } from '../customer-management-dependencies';
import { previewGroup, type GroupFailure, type GroupPreview } from '../customer-groups-flow';

/**
 * `customers.admin-customer-group-preview`: how many customers meet some conditions now, before the
 * admin saves them (marketing plan PR 5.2). A number only; writes nothing. The same keys as making
 * a group: `customers.customers.view` and `customers.groups.manage`.
 */
export class AdminCustomerGroupPreview extends UseCase<unknown, GroupPreview, GroupFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'customers.admin-customer-group-preview',
    rule: {
      kind: 'permissions',
      allOf: [CUSTOMERS_CUSTOMER_VIEW.key, CUSTOMERS_GROUPS_MANAGE.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustomerManagementDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: unknown,
  ): Promise<Result<GroupPreview, GroupFailure>> {
    return previewGroup(this.deps, context, input);
  }
}
