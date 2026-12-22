import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { AccountRepository, StaffTiedCustomerAccount } from '../ports/account.repository';

export interface CustomerAccountsTiedToStaffDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
}

export type CustomerAccountsTiedToStaffFailure = { readonly code: 'access.unavailable' };

/**
 * `identity.customer-accounts-tied-to-staff` (showcases phase 1, sales ranking): the Market's
 * customer accounts that share their sign-in address with a member of a seller's team (any
 * membership state, one row per seller) or with an admin account (`sellerId` null), so the
 * ranking job does not count a seller's own purchases of their shop, or a staff member's, as
 * sales. Rule `system`: the scheduler's job only. Account and seller ids only, never an address.
 * One read-only unit; a failed read, or more rows than the ceiling, throws, so the caller's job
 * run fails and the old ranking stays (fail closed).
 */
export class CustomerAccountsTiedToStaff extends UseCase<
  Record<string, never>,
  readonly StaffTiedCustomerAccount[],
  CustomerAccountsTiedToStaffFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.customer-accounts-tied-to-staff',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustomerAccountsTiedToStaffDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<readonly StaffTiedCustomerAccount[], CustomerAccountsTiedToStaffFailure>> {
    const read = await this.deps.unitOfWork.run<readonly StaffTiedCustomerAccount[], never>(
      context.market,
      async () => ok(await this.deps.accounts.customerAccountsTiedToStaff(context.market)),
      { readOnly: true },
    );
    return read.ok ? ok(read.value) : err({ code: 'access.unavailable' });
  }
}
