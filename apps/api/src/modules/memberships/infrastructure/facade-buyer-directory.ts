import type { Id } from '@mondapac/shared-kernel';
import type { IdentityFacade } from '../../identity';
import type { BuyerDirectory, BuyerName } from '../application/ports/member-directory';

/** The most accounts identity answers in one call. */
const BATCH = 100;

/** {@link BuyerDirectory} on identity's facade. */
export class FacadeBuyerDirectory implements BuyerDirectory {
  constructor(
    private readonly identity: Pick<
      IdentityFacade,
      'customerAccountSummaries' | 'searchCustomerAccounts'
    >,
  ) {}

  async names(...[context, ids]: Parameters<BuyerDirectory['names']>) {
    const names = new Map<Id<'Account'>, BuyerName>();
    const asked = [...new Set(ids)];
    for (let start = 0; start < asked.length; start += BATCH) {
      const answer = await this.identity
        .customerAccountSummaries(context, asked.slice(start, start + BATCH))
        .catch(() => null);
      if (answer === null) return 'unavailable';
      if (!answer.ok) return answer.error.code === 'access.denied' ? 'denied' : 'unavailable';
      for (const { accountId, displayName, email } of answer.value) {
        names.set(accountId, { displayName, email });
      }
    }
    return names;
  }

  async search(...[context, term]: Parameters<BuyerDirectory['search']>) {
    const answer = await this.identity.searchCustomerAccounts(context, term).catch(() => null);
    if (answer === null) return 'unavailable';
    if (!answer.ok) return answer.error.code === 'access.denied' ? 'denied' : 'unavailable';
    return { ids: answer.value.accountIds, capped: answer.value.capped };
  }
}
