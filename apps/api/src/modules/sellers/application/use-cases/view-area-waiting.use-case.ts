import { ok, type CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { unconfirmedBefore } from '../../domain/area-waiting';
import {
  GONE,
  type AreaWaitingLinkAnswer,
  type AreaWaitingLinkDependencies,
  type AreaWaitingLinkInput,
} from '../area-waiting-link';
import type { SellersUnavailable } from '../draft/draft-support';
import { failClosed } from '../published/read-published-stores';

/** `sellers.view-area-waiting`: what the link is for now. Rule `anonymous`: the token is the proof. */
export class ViewAreaWaiting extends UseCase<
  AreaWaitingLinkInput,
  AreaWaitingLinkAnswer,
  SellersUnavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.view-area-waiting',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AreaWaitingLinkDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, { token }: AreaWaitingLinkInput) {
    const { market } = context;
    const { unitOfWork, waiting, waitingSecrets, clock } = this.deps;
    const id = waitingSecrets.entryOf(market, token);
    if (id === null) return ok(GONE);
    const over = unconfirmedBefore(clock.now());
    return failClosed(context, 'view-area-waiting', async (): Promise<AreaWaitingLinkAnswer> => {
      const read = await unitOfWork.run(market, async () => ok(await waiting.find(market, id)), {
        readOnly: true,
      });
      const entry = read.ok ? read.value : null;
      if (entry === null) return GONE;
      const { postcode } = entry;
      if (entry.confirmedAt !== null) return { state: 'on-list', postcode };
      return entry.createdAt.epochMilliseconds > over.epochMilliseconds
        ? { state: 'waiting', postcode }
        : GONE;
    });
  }
}
