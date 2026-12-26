import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CustomersDependencies } from '../customers-dependencies';

/**
 * `customers.check-delivery-address-saved`: whether a customer's address book holds an address, for
 * the points program (marketing PR 6.5). Rule `system`. A yes or no only: no address is opened.
 */
export class CheckDeliveryAddressSaved extends UseCase<
  { readonly accountId: string },
  boolean,
  { readonly code: 'validation.failed' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'customers.check-delivery-address-saved',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<CustomersDependencies, 'unitOfWork' | 'addresses'>,
  ) {
    super(gate);
  }

  protected async handle(
    { market }: CallContext,
    input: { readonly accountId: string },
  ): Promise<Result<boolean, { readonly code: 'validation.failed' }>> {
    const accountId =
      typeof input?.accountId === 'string' ? parseId<'Account'>(input.accountId) : null;
    if (accountId === null || !accountId.ok) return err({ code: 'validation.failed' });
    return this.deps.unitOfWork.run<boolean, never>(
      market,
      async () => ok((await this.deps.addresses.list(market, accountId.value)).length > 0),
      { readOnly: true },
    );
  }
}
