import type { CallContext, Clock, Id, IdGenerator, Temporal } from '@mondapac/shared-kernel';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { SecurityEvents } from '../../../../platform/security-events/security-events';
import { Account } from '../../domain/account';
import type { EmailAddress } from '../../domain/email-address';
import { openSession } from '../../domain/session';
import type { SignUpSource } from '../../domain/sign-up-source';
import type { AccountRepository } from '../ports/account.repository';
import type { ExternalIdentityRepository } from '../ports/external-identity.repository';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { SessionTokens } from '../ports/session-secrets';
import type { SessionRepository } from '../ports/session.repository';
import type { SignInProviderName } from '../ports/sign-in-providers';
import type { SignInRecord, SignInRecordRepository } from '../ports/sign-in-record.repository';
import type { SignUpSourceRepository } from '../ports/sign-up-source.repository';
import { recordSignInSecurityEvent } from '../security-events';
import type { SignInClient } from '../sign-in/sign-in-flow';
import { signUpDayOf } from '../sign-up/sign-up-source-days';

// What the use cases that sign a customer in through a provider share (the redirect flow and Google
// One Tap): the session of a connected account, a new account with its provider identity, and the
// sign-in record. Each runs inside the caller's unit.

export interface ProviderSessionDependencies {
  readonly accounts: AccountRepository;
  readonly externalIdentities: ExternalIdentityRepository;
  readonly sessions: SessionRepository;
  readonly records: SignInRecordRepository;
  readonly securityEvents: SecurityEvents;
  readonly tokens: SessionTokens;
  readonly outbox: OutboxWriter;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** Where new accounts were created, kept for at most 34 days. */
  readonly signUpSources: SignUpSourceRepository;
}

/** One attempt: the provider, the browser, and where a new account is created (null: not said). */
export interface ProviderAttempt {
  readonly provider: SignInProviderName;
  readonly client: SignInClient;
  readonly signUpSource?: SignUpSource | null;
}

export interface ProviderSessionOpened {
  readonly kind: 'signed-in';
  readonly sessionToken: string;
}

/** The known account's session, or its refusal. */
export async function openProviderAccount(
  deps: ProviderSessionDependencies,
  context: CallContext,
  attempt: ProviderAttempt,
  accountId: Id<'Account'>,
  now: Temporal.Instant,
): Promise<
  ProviderSessionOpened | { readonly kind: 'refused'; readonly code: 'account.disabled' }
> {
  const account = await deps.accounts.findById(context.market, accountId);
  if (account === null || account.state.population !== 'customer') {
    throw new Error('provider sign-in: a provider identity without its customer account');
  }
  if (account.state.status !== 'active') {
    await recordProviderAttempt(deps, context, attempt, accountId, 'account.disabled', null, now);
    return { kind: 'refused', code: 'account.disabled' };
  }
  return {
    kind: 'signed-in',
    sessionToken: await openProviderSession(deps, context, attempt, accountId, now),
  };
}

/** Inside a serializable unit: the new account, its provider identity and a session. */
export async function createProviderAccount(
  deps: ProviderSessionDependencies,
  context: CallContext,
  attempt: ProviderAttempt,
  person: { readonly subject: string; readonly email: EmailAddress },
  passwordHash: string,
  now: Temporal.Instant,
): Promise<ProviderSessionOpened> {
  const { market } = context;
  const account = Account.registerCustomerWithProvider({
    id: deps.ids.next<'Account'>(),
    marketId: market.marketId,
    email: person.email,
    passwordHash,
    now,
  });
  const added = await deps.accounts.add(market, account);
  if (!added.ok) throw new Error(`provider sign-in: ${added.error.code}`);
  const linked = await deps.externalIdentities.add(market, {
    accountId: account.state.id,
    provider: attempt.provider,
    subject: person.subject,
    createdAt: now,
  });
  if (!linked.ok) throw new Error(`provider sign-in: ${linked.error.code}`);
  if (attempt.signUpSource != null) {
    await deps.signUpSources.put(market, account.state.id, attempt.signUpSource, signUpDayOf(now));
  }
  await deps.outbox.append(context, [...account.pendingEvents]);
  return {
    kind: 'signed-in',
    sessionToken: await openProviderSession(deps, context, attempt, account.state.id, now),
  };
}

async function openProviderSession(
  deps: ProviderSessionDependencies,
  context: CallContext,
  attempt: ProviderAttempt,
  accountId: Id<'Account'>,
  now: Temporal.Instant,
): Promise<string> {
  const { market } = context;
  const lifetime = deps.policy.sessionLifetime(market, 'customer');
  if (lifetime === null) throw new Error('provider sign-in: no customer session lifetime');
  const issued = deps.tokens.issue();
  const session = openSession({
    id: deps.ids.next<'Session'>(),
    marketId: market.marketId,
    accountId,
    population: 'customer',
    transport: 'cookie',
    device: attempt.client.device ?? null,
    lifetime,
    now,
  });
  await deps.sessions.add(market, session, issued.tokenHash);
  await recordProviderAttempt(deps, context, attempt, accountId, 'signed-in', session.id, now);
  return issued.token;
}

/** One sign-in record (identity design 10.2): never the email, the subject or a token. */
export async function recordProviderAttempt(
  deps: Pick<ProviderSessionDependencies, 'records' | 'securityEvents' | 'ids'>,
  context: CallContext,
  attempt: Pick<ProviderAttempt, 'client'>,
  accountId: Id<'Account'> | null,
  outcome: string,
  sessionId: Id<'Session'> | null,
  now: Temporal.Instant,
): Promise<void> {
  const record: SignInRecord = {
    id: deps.ids.next<'SignInRecord'>(),
    population: 'customer',
    accountId,
    // A success is `signed-in`, as for a password, so it counts as the last sign-in (8.6).
    outcome: outcome === 'signed-in' ? outcome : `provider.${outcome}`,
    occurredAt: now,
    address: attempt.client.address,
    sessionId,
    correlationId: context.correlationId,
    device: attempt.client.device ?? null,
  };
  await deps.records.add(context.market, record);
  await recordSignInSecurityEvent(deps.securityEvents, context, record);
}
