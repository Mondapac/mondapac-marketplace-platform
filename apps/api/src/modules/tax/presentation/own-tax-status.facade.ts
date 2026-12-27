import { err, type CallContext } from '@mondapac/shared-kernel';
import type { ReadOwnRegistrations } from '../application/use-cases/read-own-registrations.use-case';
import type { ReadOwnTaxStatus } from '../application/use-cases/read-own-tax-status.use-case';
import type { OwnTaxStatusFacade } from '../contracts/own-tax-status.contract';

/** Passes the caller's `CallContext` unchanged to the use case, so the gate runs. */
export class OwnTaxStatusFacadeImplementation implements OwnTaxStatusFacade {
  constructor(
    private readonly read: ReadOwnTaxStatus,
    private readonly readAll: ReadOwnRegistrations,
  ) {}

  async ownTaxStatus(context: CallContext) {
    const answer = await this.read.execute(context, {});
    // An actor the rule does not admit learns nothing: a fault to its caller, never a status.
    return answer.ok ? answer : err({ code: 'tax.unavailable' } as const);
  }

  async ownRegistrations(context: CallContext) {
    const answer = await this.readAll.execute(context, {});
    return answer.ok ? answer : err({ code: 'tax.unavailable' } as const);
  }
}
