import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { AccountSource, AccountSources } from '../../src/modules/customers';

/** The one source of each buyer account in memory: the first claim stays, a repeat is held. */
export class MemoryAccountSources implements AccountSources {
  readonly rows = new Map<string, AccountSource>();
  readonly claims: AccountSource[] = [];
  /** Answers every question with a failure. */
  broken = false;

  private readonly failure = { ok: false as const, error: { code: 'marketing.unavailable' } };
  private ownKey(context: CallContext): string {
    return (context.actor as { accountId: string }).accountId;
  }

  ownSource(context: CallContext) {
    return Promise.resolve(
      this.broken ? this.failure : ok(this.rows.get(this.ownKey(context)) ?? null),
    );
  }

  claimOwn(context: CallContext, source: AccountSource): ReturnType<AccountSources['claimOwn']> {
    if (this.broken) return Promise.resolve(this.failure);
    this.claims.push(source);
    const key = this.ownKey(context);
    const held = this.rows.get(key);
    if (held === undefined) this.rows.set(key, source);
    return Promise.resolve(
      ok(
        held === undefined || JSON.stringify(held) === JSON.stringify(source)
          ? ('held' as const)
          : ('taken' as const),
      ),
    );
  }

  sourceOf(_context: CallContext, accountId: Id<'Account'>) {
    return Promise.resolve(this.broken ? this.failure : ok(this.rows.get(accountId) ?? null));
  }
}
