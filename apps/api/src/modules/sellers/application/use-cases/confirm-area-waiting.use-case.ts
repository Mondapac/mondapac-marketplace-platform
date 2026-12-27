import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { unconfirmedBefore } from '../../domain/area-waiting';
import {
  GONE,
  type AreaWaitingLinkAnswer,
  type AreaWaitingLinkDependencies,
  type AreaWaitingLinkInput,
} from '../area-waiting-link';
import type { SellersUnavailable } from '../draft/draft-support';
import type { AreaWaitingSecrets } from '../ports/area-waiting';
import { failClosed } from '../published/read-published-stores';

/**
 * `sellers.confirm-area-waiting`: the person confirms the address, which puts them on the list once: an
 * older place of the same address goes. Pressing twice changes nothing. Rule `anonymous`, by the token.
 */
export class ConfirmAreaWaiting extends UseCase<
  AreaWaitingLinkInput,
  AreaWaitingLinkAnswer,
  SellersUnavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.confirm-area-waiting',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AreaWaitingLinkDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { token }: AreaWaitingLinkInput,
  ): Promise<Result<AreaWaitingLinkAnswer, SellersUnavailable>> {
    const id = this.deps.waitingSecrets.entryOf(context.market, token);
    if (id === null) return ok(GONE);
    const read = await failClosed(context, 'confirm-area-waiting', async () => {
      // Two requests of one address confirmed at once: the second takes the place of the first.
      const first = await this.#confirm(context, id);
      return first.ok ? first : this.#confirm(context, id);
    });
    if (!read.ok) return read;
    return read.value.ok ? read.value : err({ code: 'sellers.unavailable' });
  }

  #confirm(
    { market }: CallContext,
    id: NonNullable<ReturnType<AreaWaitingSecrets['entryOf']>>,
  ): Promise<Result<AreaWaitingLinkAnswer, 'raced'>> {
    const { unitOfWork, waiting, clock } = this.deps;
    const now = clock.now();
    return unitOfWork.run<AreaWaitingLinkAnswer, 'raced'>(market, async () => {
      const entry = await waiting.find(market, id);
      if (entry === null) return ok(GONE);
      const onList: AreaWaitingLinkAnswer = { state: 'on-list', postcode: entry.postcode };
      if (entry.confirmedAt !== null) return ok(onList);
      const madeAfter = unconfirmedBefore(now);
      // Before the older place is touched: a link that is over must not take it away.
      if (entry.createdAt.epochMilliseconds <= madeAfter.epochMilliseconds) return ok(GONE);
      const outcome = await waiting.confirm(market, entry, { now, madeAfter });
      // Not confirmed after all (deleted or confirmed this moment): the older place must stay.
      return outcome === 'confirmed' ? ok(onList) : err('raced');
    });
  }
}
