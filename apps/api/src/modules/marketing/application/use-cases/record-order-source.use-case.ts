import { err } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import { isActingAs } from '../shared';
import {
  recordOrderSource,
  type OrderSourceDependencies,
  type RecordOrderSourceInput,
} from '../order-source-flow';

/** Whose order it is comes from the session, never from the caller. */
type Input = Omit<RecordOrderSourceInput, 'accountId'>;

/**
 * `marketing.record-order-source`: checkout says which promotions and which remembered link the
 * customer's order came with (rule `own-resources`, customers only, never an acting-as session).
 *
 * In-process only, for ordering's checkout: the order id and its promotions come from the caller,
 * so this use case must never get a controller or an AI tool.
 */
export class RecordOrderSource extends UseCase<
  Input,
  { readonly recorded: boolean },
  AccessDenied
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.record-order-source',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderSourceDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: Input) {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'customer' || isActingAs(context)) {
      return err({ code: 'access.denied' } as const);
    }
    return recordOrderSource(this.deps, context, { ...input, accountId: actor.accountId });
  }
}
