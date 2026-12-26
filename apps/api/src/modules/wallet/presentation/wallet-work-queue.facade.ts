import type { CallContext } from '@mondapac/shared-kernel';
import type { WorkQueueCountQuery } from '../../../platform/work-queue/work-queue-count';
import type { CountCreditRequests } from '../application/use-cases/count-credit-requests.use-case';
import type { WalletWorkQueueFacade } from '../contracts';

/** Passes the caller's `CallContext` unchanged to the use case, so the gate runs. */
export class WalletWorkQueueFacadeImplementation implements WalletWorkQueueFacade {
  constructor(private readonly creditRequestsUseCase: CountCreditRequests) {}

  creditRequests(context: CallContext, query: WorkQueueCountQuery) {
    return this.creditRequestsUseCase.execute(context, query);
  }
}
