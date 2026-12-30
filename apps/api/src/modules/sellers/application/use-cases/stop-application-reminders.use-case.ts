import { err, ok, type CallContext, type Clock } from '@mondapac/shared-kernel';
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
 * reminders. Rule `anonymous`, by the token of the mail's link, which can do nothing else. A token that is
 * cut off or was never made is `link.rejected`, so nobody reads "stopped" over a broken link. Every token
 * we made gets the same answer: also when nothing is there to stop.
 */
export class StopApplicationReminders extends UseCase<
  { readonly token: unknown },
  { readonly stopped: true },
  SellersUnavailable | { readonly code: 'link.rejected' }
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
    if (sellerId === null) return err({ code: 'link.rejected' as const });
    return failClosed(context, 'stop-application-reminders', async () => {
      await unitOfWork.run(market, async () =>
        ok(await reminders.stop(market, sellerId, clock.now())),
      );
      return { stopped: true } as const;
    });
  }
}
