import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { unconfirmedBefore } from '../../domain/area-waiting';
import type { SellersUnavailable } from '../draft/draft-support';
import type { AreaWaitingSecrets, AreaWaitingStore } from '../ports/area-waiting';
import { failClosed } from '../published/read-published-stores';

/**
 * What the link of a mail finds. `gone`: there is no such entry, whatever the reason (over, left,
 * mailed, a newer request took its place, or a token nobody made).
 */
export type AreaWaitingLinkAnswer =
  { readonly state: 'waiting' | 'on-list'; readonly postcode: string } | { readonly state: 'gone' };

export interface AreaWaitingLinkDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly waiting: AreaWaitingStore;
  readonly waitingSecrets: AreaWaitingSecrets;
  readonly clock: Clock;
}

type LinkInput = { readonly token: unknown };
const GONE: AreaWaitingLinkAnswer = { state: 'gone' };

/** `sellers.view-area-waiting`: what the link is for now. Rule `anonymous`: the token is the proof. */
export class ViewAreaWaiting extends UseCase<LinkInput, AreaWaitingLinkAnswer, SellersUnavailable> {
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

  protected async handle(context: CallContext, { token }: LinkInput) {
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

/**
 * `sellers.confirm-area-waiting`: the person confirms the address, which puts them on the list once: an
 * older place of the same address goes. Pressing twice changes nothing. Rule `anonymous`, by the token.
 */
export class ConfirmAreaWaiting extends UseCase<
  LinkInput,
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
    { token }: LinkInput,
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

/** `sellers.leave-area-waiting`: takes the entry off the list for good. Rule `anonymous`, by the token. */
export class LeaveAreaWaiting extends UseCase<
  LinkInput,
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
  protected async handle(context: CallContext, { token }: LinkInput) {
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
