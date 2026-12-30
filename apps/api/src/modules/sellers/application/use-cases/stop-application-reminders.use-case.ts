import { ok, type CallContext, type Clock } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { SellersUnavailable } from '../draft/draft-support';
import type { ApplicationReminderStore, ReminderStopTokens } from '../ports/application-reminders';
import { failClosed } from '../published/read-published-stores';

export interface StopApplicationRemindersDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly reminders: ApplicationReminderStore;
  readonly stopTokens: ReminderStopTokens;
  readonly clock: Clock;
}

/**
 * `sellers.stop-application-reminders` (seller sign-up journey PR 4.1): the seller wants no more
 * reminders. Rule `anonymous`, by the token of the mail's link, which can do nothing else. The answer is
 * the same for a token nobody made, so it tells nothing about any seller.
 */
export class StopApplicationReminders extends UseCase<
  { readonly token: unknown },
  { readonly stopped: true },
  SellersUnavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.stop-application-reminders',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StopApplicationRemindersDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, { token }: { readonly token: unknown }) {
    const { market } = context;
    const { unitOfWork, reminders, stopTokens, clock } = this.deps;
    const sellerId = stopTokens.sellerOf(market, token);
    return failClosed(context, 'stop-application-reminders', async () => {
      if (sellerId !== null) {
        await unitOfWork.run(market, async () =>
          ok(await reminders.stop(market, sellerId, clock.now())),
        );
      }
      return { stopped: true } as const;
    });
  }
}
