import { err } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { Logger } from '@nestjs/common';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AssistantDependencies } from '../assistant-dependencies';
import {
  readListPhoto,
  type ReadListPhotoFailure,
  type ReadListPhotoInput,
  type ReadListPhotoResult,
} from '../list-photo-flow';

const logger = new Logger('ReadListPhoto');

function logged(
  name: string,
  context: CallContext,
  result: Awaited<ReturnType<typeof readListPhoto>>,
) {
  logger.log({
    msg: name,
    code: result.ok ? 'read' : result.error.code,
    ...(result.ok ? { items: result.value.items.length } : {}),
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return result;
}

/**
 * `assistant.read-list-photo`: a signed-in customer's photo of a shopping list, read into lines to
 * check (stage 3, ADR-0062). Rule `own-resources`: the customer comes from the session. Nothing is
 * planned or stored, and the photo and its lines are not logged: the log has codes and counts only.
 */
export class ReadListPhoto extends UseCase<
  ReadListPhotoInput,
  ReadListPhotoResult,
  ReadListPhotoFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.read-list-photo',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AssistantDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: ReadListPhotoInput) {
    const actor = context.actor;
    if (actor.kind !== 'authenticated' || actor.population !== 'customer') {
      return err({ code: 'access.denied' } as const);
    }
    const result = await readListPhoto(
      this.deps,
      context,
      { kind: 'customer', accountId: actor.accountId },
      input,
    );
    return logged('assistant.read-list-photo', context, result);
  }
}

type GuestInput = ReadListPhotoInput & {
  /** The assistant guest cookie's token, or null. */
  readonly token: string | null;
  /** The client origin (IPv4 address or IPv6 /64), for the per-origin photo limit. */
  readonly origin: string | null;
};

/**
 * `assistant.read-guest-list-photo`: a guest's photo of a shopping list (rule `anonymous`, no
 * session read). Counted per origin and, with the assistant cookie, per guest token.
 */
export class ReadGuestListPhoto extends UseCase<
  GuestInput,
  ReadListPhotoResult,
  ReadListPhotoFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.read-guest-list-photo',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AssistantDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: GuestInput) {
    const result = await readListPhoto(
      this.deps,
      context,
      { kind: 'guest', token: input.token, origin: input.origin },
      input,
    );
    return logged('assistant.read-guest-list-photo', context, result);
  }
}
