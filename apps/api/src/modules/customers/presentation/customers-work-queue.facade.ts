import type { CallContext } from '@mondapac/shared-kernel';
import type { WorkQueueCountQuery } from '../../../platform/work-queue/work-queue-count';
import type { CountDeletionRequests } from '../application/use-cases/count-deletion-requests.use-case';
import type { CustomersWorkQueueFacade } from '../contracts';

/** Passes the caller's `CallContext` unchanged to the use case, so the gate runs. */
export class CustomersWorkQueueFacadeImplementation implements CustomersWorkQueueFacade {
  constructor(private readonly deletionRequestsUseCase: CountDeletionRequests) {}

  deletionRequests(context: CallContext, query: WorkQueueCountQuery) {
    return this.deletionRequestsUseCase.execute(context, query);
  }
}
