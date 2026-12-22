import type { CallContext } from '@mondapac/shared-kernel';
import type { IdentityFacade } from '../../identity';
import type { StaffTiesReader } from '../application/ports/offer-sales-ranks.store';

/**
 * {@link StaffTiesReader} over identity's facade, with the job's system context unchanged. A
 * refusal throws: the ranking must not be rebuilt without its exclusions (fail closed).
 */
export class IdentityStaffTiesReader implements StaffTiesReader {
  constructor(private readonly identity: IdentityFacade) {}

  async tiedAccounts(
    context: CallContext,
  ): Promise<readonly { readonly accountId: string; readonly sellerId: string | null }[]> {
    const answer = await this.identity.customerAccountsTiedToStaff(context);
    if (!answer.ok) throw new Error(`identity refused the staff ties: ${answer.error.code}`);
    return answer.value;
  }
}
