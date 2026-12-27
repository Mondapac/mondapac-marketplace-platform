import { ok, type CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AreaWaitingLinkDependencies, AreaWaitingLinkInput } from '../area-waiting-link';
import type { SellersUnavailable } from '../draft/draft-support';
import { failClosed } from '../published/read-published-stores';

/** `sellers.leave-area-waiting`: takes the entry off the list for good. Rule `anonymous`, by the token. */
export class LeaveAreaWaiting extends UseCase<
  AreaWaitingLinkInput,
  { readonly left: true },
  SellersUnavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.leave-area-waiting',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AreaWaitingLinkDependencies,
  ) {
    super(gate);
  }

  /** The same answer when there was nothing to delete: either way the address is not on the list. */
  protected async handle(context: CallContext, { token }: AreaWaitingLinkInput) {
    const { market } = context;
    const { unitOfWork, waiting, waitingSecrets } = this.deps;
    const id = waitingSecrets.entryOf(market, token);
    return failClosed(context, 'leave-area-waiting', async () => {
      if (id !== null) {
        await unitOfWork.run(market, async () => ok(await waiting.remove(market, id)));
      }
      return { left: true } as const;
    });
  }
}
