import { err } from '@mondapac/shared-kernel';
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
    return loggedListPhoto('assistant.read-list-photo', context, result);
  }
}
