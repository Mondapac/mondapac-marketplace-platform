import type { CallContext } from '@mondapac/shared-kernel';
import type { CustomersReadFacade } from '../../customers';
import type { TeamAccounts } from '../application/ports/reviews-settings-source';

/**
 * {@link TeamAccounts} on `customers`' read facade (reviews v2 phase 0, PR 1b): the buyer asks
 * whether they themselves are in the team group, with their own context (rule `own-resources`). A
 * refusal, an unknown or archived group, one with conditions, or a throw is "not team" (fail closed).
 */
export class FacadeTeamAccounts implements TeamAccounts {
  constructor(private readonly customers: CustomersReadFacade) {}

  async isTeam(context: CallContext, groupId: string): Promise<boolean> {
    try {
      const answer = await this.customers.isOwnGroupMember(context, groupId);
      // Team accounts are chosen one by one: a group with conditions would let any buyer in.
      return answer.ok && answer.value.member && answer.value.kind === 'manual';
    } catch {
      return false;
    }
  }
}
