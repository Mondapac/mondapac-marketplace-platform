import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import { CUSTOMER_ACCOUNT_VIEW } from '../../../identity';
import { adminAccountOf } from '../customer-list-flow';
import type { CustomerManagementDependencies } from '../customer-management-dependencies';
import { accountIdOf } from '../customer-page-flow';

type Input = { readonly accountId: unknown };
type Failure = AccessDenied | { readonly code: 'customers.customer-not-found' };

/**
 * `customers.note-address-shown` (accounting PR 3.1): "Showed a full address" on the customer's
 * timeline, for a page of another module that shows it (a dispute's evidence pack). The other module
 * writes its own audit row. Key `identity.customer-account.view`.
 */
export class NoteAddressShown extends UseCase<Input, true, Failure> {
  static override readonly access: AccessDeclaration = {
    name: 'customers.note-address-shown',
    rule: { kind: 'permissions', allOf: [CUSTOMER_ACCOUNT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustomerManagementDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: Input): Promise<Result<true, Failure>> {
    const me = isPlatformAdminActor(context.actor) ? adminAccountOf(context) : null;
    if (me === null) return err({ code: 'access.denied' });
    const accountId = accountIdOf(input?.accountId);
    if (accountId === null) return err({ code: 'customers.customer-not-found' });
    const { market } = context;
    return this.deps.unitOfWork.run<true, Failure>(market, async () => {
      const [row] = await this.deps.listReader.rowsByIds(market, [accountId]);
      if (row === undefined) return err({ code: 'customers.customer-not-found' });
      const now = this.deps.clock.now();
      await this.deps.timeline.record(
        market,
        {
          id: this.deps.ids.next<'CustomerTimelineEntry'>(),
          accountId,
          occurredAt: now,
          kind: 'address-revealed',
          ref: null,
          actorAccountId: me,
          detail: 'address',
          sourceEventId: null,
        },
        now,
      );
      return ok(true as const);
    });
  }
}
