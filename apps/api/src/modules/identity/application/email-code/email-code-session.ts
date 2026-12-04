import type { CallContext, Clock, Id, IdGenerator, Temporal } from '@mondapac/shared-kernel';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { SecurityEvents } from '../../../../platform/security-events/security-events';
import type { Account } from '../../domain/account';
import { openSession } from '../../domain/session';
import type { AccountRepository } from '../ports/account.repository';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { SessionRepository } from '../ports/session.repository';
import type { SessionTokens } from '../ports/session-secrets';
import type { SignInRecord, SignInRecordRepository } from '../ports/sign-in-record.repository';
import { recordSignInSecurityEvent } from '../security-events';
import type { SignInClient } from '../sign-in/sign-in-flow';

/** What an email-code use case needs to open a customer session and record the attempt. */
export interface EmailCodeSessionDependencies {
  readonly accounts: AccountRepository;
  readonly sessions: SessionRepository;
  readonly records: SignInRecordRepository;
  readonly securityEvents: SecurityEvents;
  readonly tokens: SessionTokens;
  readonly outbox: OutboxWriter;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/** A new customer session. The token goes into the cookie only, never a body or a log. */
export interface EmailCodeSignedIn {
  readonly code: 'signed-in';
  readonly token: string;
  readonly absoluteLifetimeSeconds: number;
  /** Whether this sign-in created the account. */
  readonly created: boolean;
}

/**
 * One sign-in record (identity design 10.2) and its security event: never the email, the code
 * or a token. A success is `signed-in`, as for a password, so it counts as the last sign-in.
 */
export async function recordEmailCodeAttempt(
  deps: Pick<EmailCodeSessionDependencies, 'records' | 'securityEvents' | 'ids'>,
  context: CallContext,
  client: SignInClient,
  accountId: Id<'Account'> | null,
  outcome: string,
  sessionId: Id<'Session'> | null,
  now: Temporal.Instant,
): Promise<void> {
  const record: SignInRecord = {
    id: deps.ids.next<'SignInRecord'>(),
    population: 'customer',
    accountId,
    outcome,
    occurredAt: now,
    address: client.address,
    sessionId,
    correlationId: context.correlationId,
    device: client.device ?? null,
  };
  await deps.records.add(context.market, record);
  await recordSignInSecurityEvent(deps.securityEvents, context, record);
}

/**
 * Inside the caller's unit, for an active customer account the correct code proved: the email is
 * verified if it was not (the code proved the mailbox, so an unconfirmed password sign-up needs
 * no link any more), a new customer session opens, and the success is recorded. The session is
 * the customer session of the password sign-in: the same lifetimes, cookie and CSRF token.
 */
export async function openEmailCodeSession(
  deps: EmailCodeSessionDependencies,
  context: CallContext,
  client: SignInClient,
  account: Account,
  now: Temporal.Instant,
): Promise<string> {
  const { market } = context;
  const lifetime = deps.policy.sessionLifetime(market, 'customer');
  if (lifetime === null) throw new Error('email-code: no customer session lifetime');
  if (account.verifyEmail(now)) {
    await deps.accounts.save(market, account);
    await deps.outbox.append(context, [...account.pendingEvents]);
  }
  const issued = deps.tokens.issue();
  const session = openSession({
    id: deps.ids.next<'Session'>(),
    marketId: market.marketId,
    accountId: account.state.id,
    population: 'customer',
    transport: 'cookie',
    device: client.device ?? null,
    lifetime,
    now,
  });
  await deps.sessions.add(market, session, issued.tokenHash);
  await recordEmailCodeAttempt(
    deps,
    context,
    client,
    account.state.id,
    'signed-in',
    session.id,
    now,
  );
  return issued.token;
}
