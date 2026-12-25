import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SOURCE_PAGE_LIMIT, type InvitedCustomer } from '../../contracts/account-sources';
import type { InvitationFailure, InvitationDependencies } from '../seller-invitations-flow';

export interface ListInvitedCustomersInput {
  readonly after: Id<'Account'> | null;
  readonly limit: number;
}

type Failure = Extract<InvitationFailure, { code: 'customers.unavailable' }> | InvalidPage;
interface InvalidPage {
  readonly code: 'validation.failed';
}

/**
 * `customers.list-invited-customers`: the active attributions by account id, a page at a time, for
 * marketing's copy of the older ones (marketing plan PR 3.2). Rule `system`; ids and the instant
 * only. Not exposed over HTTP.
 */
export class ListInvitedCustomers extends UseCase<
  ListInvitedCustomersInput,
  readonly InvitedCustomer[],
  Failure
> {
  static override readonly access: AccessDeclaration = {
    name: 'customers.list-invited-customers',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: InvitationDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ListInvitedCustomersInput,
  ): Promise<Result<readonly InvitedCustomer[], Failure>> {
    const { after, limit } = input;
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > SOURCE_PAGE_LIMIT ||
      (after !== null && !parseId<'Account'>(after).ok)
    ) {
      return err({ code: 'validation.failed' });
    }
    return this.deps.unitOfWork.run<readonly InvitedCustomer[], Failure>(
      context.market,
      async () => {
        const rows = await this.deps.attributions.activeAfter(context.market, after, limit);
        return ok(
          rows.map((row) => ({
            accountId: row.accountId,
            sellerId: row.sellerId,
            since: row.attributedAt,
          })),
        );
      },
      { readOnly: true },
    );
  }
}
