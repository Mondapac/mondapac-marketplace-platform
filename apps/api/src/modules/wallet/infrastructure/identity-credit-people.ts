import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { IdentityFacade } from '../../identity';
import type { CreditCustomerName, CreditPeople } from '../application/ports/credit-people';

/** The most accounts identity answers in one call. */
const BATCH = 100;

const why = (code: string) => (code === 'access.denied' ? 'denied' : 'unavailable');

function* batches<T>(all: readonly T[]): Generator<readonly T[]> {
  const asked = [...new Set(all)];
  for (let start = 0; start < asked.length; start += BATCH) yield asked.slice(start, start + BATCH);
}

/** {@link CreditPeople} on identity's facade, with the admin's own context. */
export class IdentityCreditPeople implements CreditPeople {
  constructor(
    private readonly identity: Pick<
      IdentityFacade,
      'changeActors' | 'customerAccountSummaries' | 'searchCustomerAccounts'
    >,
  ) {}

  async customers(context: CallContext, ids: readonly Id<'Account'>[]) {
    const names = new Map<string, CreditCustomerName>();
    for (const batch of batches(ids)) {
      const answer = await this.identity.customerAccountSummaries(context, batch).catch(() => null);
      if (answer === null) return 'unavailable' as const;
      if (!answer.ok) return why(answer.error.code);
      for (const { accountId, displayName, email } of answer.value) {
        names.set(accountId, { displayName: displayName?.trim() || null, email });
      }
    }
    return names;
  }

  async search(context: CallContext, term: string) {
    const answer = await this.identity.searchCustomerAccounts(context, term).catch(() => null);
    if (answer === null) return 'unavailable' as const;
    return answer.ok ? answer.value : why(answer.error.code);
  }

  async admins(context: CallContext, ids: readonly Id<'Account'>[]) {
    const names = new Map<string, string>();
    for (const batch of batches(ids)) {
      const answer = await this.identity.changeActors(context, batch).catch(() => null);
      if (answer === null || !answer.ok) return names;
      for (const { accountId, displayName } of answer.value) {
        const name = displayName?.trim();
        if (name) names.set(accountId, name);
      }
    }
    return names;
  }
}
