import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AssistantDependencies } from '../assistant-dependencies';
import {
  loggedListPhoto,
  readListPhoto,
  type ReadListPhotoFailure,
  type ReadListPhotoInput,
  type ReadListPhotoResult,
} from '../list-photo-flow';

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
    return loggedListPhoto('assistant.read-guest-list-photo', context, result);
  }
}
