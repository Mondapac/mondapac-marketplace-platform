import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AssistantDependencies } from '../assistant-dependencies';

/** Conversations one unit deletes at most. */
export const FORGET_BATCH_SIZE = 200;

export interface ForgetBuyerConversationsInput {
  readonly accountId: Id<'Account'>;
}

/**
 * `assistant.forget-buyer-conversations` (FE-20261226-assistant-chats-erased-with-account): account
 * erasure deletes every conversation of the buyer in the Market, with its messages, ratings and
 * key, whatever its retention. Rule `system`: the customers deletion job calls it through the
 * assistant privacy facade, after identity erased the account. A turn that was still running then
 * creates nothing (`ConversationRepository.create`). Batches of 200 until none is left. Safe to run
 * twice. Not exposed over HTTP.
 */
export class ForgetBuyerConversations extends UseCase<
  ForgetBuyerConversationsInput,
  { readonly conversations: number },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'assistant.forget-buyer-conversations',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AssistantDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ForgetBuyerConversationsInput,
  ): Promise<Result<{ readonly conversations: number }, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const { unitOfWork, conversations } = this.deps;
    let erased = 0;
    for (;;) {
      const done = await unitOfWork.run<number, never>(market, async () =>
        ok(await conversations.eraseOfAccount(market, input.accountId, FORGET_BATCH_SIZE)),
      );
      if (!done.ok) return done;
      erased += done.value;
      if (done.value === 0) return ok({ conversations: erased });
    }
  }
}
