import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { IdentityFacade } from '../../identity';
import type { MemberName, MemberPeers } from '../application/ports/member-peers';

/** The most accounts identity answers in one call. */
const BATCH = 100;

const why = (code: string) => (code === 'access.denied' ? 'denied' : 'unavailable');

/** {@link MemberPeers} on identity's facade, with the admin's own context. */
export class FacadeMemberPeers implements MemberPeers {
  constructor(
    private readonly identity: Pick<
      IdentityFacade,
      | 'customerAccountIsOwn'
      | 'customerAccountOf'
      | 'customerAccountSummaries'
      | 'searchCustomerAccounts'
    >,
  ) {}

  async names(context: CallContext, ids: readonly Id<'Account'>[]) {
    const names = new Map<string, MemberName>();
    const asked = [...new Set(ids)];
    for (let start = 0; start < asked.length; start += BATCH) {
      const answer = await this.identity
        .customerAccountSummaries(context, asked.slice(start, start + BATCH))
        .catch(() => null);
      if (answer === null) return 'unavailable' as const;
      if (!answer.ok) return why(answer.error.code);
      for (const { accountId, displayName, email } of answer.value) {
        names.set(accountId, { displayName, email });
      }
    }
    return names;
  }

  async search(context: CallContext, term: string) {
    const answer = await this.identity.searchCustomerAccounts(context, term).catch(() => null);
    if (answer === null) return 'unavailable' as const;
    return answer.ok ? answer.value : why(answer.error.code);
  }

  async standing(context: CallContext, accountId: Id<'Account'>) {
    const found = await this.identity.customerAccountOf(context, accountId).catch(() => null);
    if (found === null || !found.ok) return 'unavailable';
    if (found.value === null) return 'not-found';
    const own = await this.identity.customerAccountIsOwn(context, accountId).catch(() => null);
    if (own === null || !own.ok) return 'unavailable';
    return own.value ? 'own' : 'other';
  }
}
