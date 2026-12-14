import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Population, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SellerAccessStateCode } from '../../domain/seller-access';
import type { StorefrontAppearance } from '../../domain/storefront-appearance';
import type { EffectiveKeyResolver } from '../access/effective-keys';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { AccountRepository } from '../ports/account.repository';
import type { RoleGrantReader } from '../ports/role-grant-reader';
import type { SecondFactorRepository } from '../ports/second-factor.repository';
import type { SellerAccessRepository } from '../ports/seller-access.repository';
import type { SessionRepository } from '../ports/session.repository';
import type { SignInRecordRepository } from '../ports/sign-in-record.repository';

/**
 * The actor's own summary (identity design 8.1 `describeActor`, 8.6 rows 2 and 9). The ids and
 * codes are what the facade returns; `email` and `displayName` are personal data for the HTTP
 * summary only and never go into an event, a log or an audit row. The role and the seller's
 * access state are read from slice 5; the effective permission keys from slice 8a-1, by the
 * gate's own resolver; whether the second factor is active from slice 7b.
 */
export interface ActorSummary {
  readonly accountId: Id<'Account'>;
  readonly population: Population;
  readonly sellerId: Id<'Seller'> | null;
  /** The account's one role (Phase 2); null for a customer, who never has one (R2). */
  readonly roleId: string | null;
  /** The effective keys (`effectiveKeysOf`), sorted. A hint: the gate also checks the seller state. */
  readonly permissionKeys: readonly string[];
  /** The seller's access state for a seller-side actor (3.3); null otherwise. */
  readonly sellerAccessState: SellerAccessStateCode | null;
  readonly secondFactorActive: boolean;
  /**
   * The previous successful sign-in of the account, before the one that opened this session
   * (ISO 8601, UTC); null when there is none or the records no longer hold it (they are purged
   * after the Market's retention). The time only: never an address (profile package).
   */
  readonly lastSignInAt: string | null;
  readonly email: string;
  /** Null for a customer (identity design 2.1). */
  readonly displayName: string | null;
  /** The holder's own IANA time zone, or null when none was chosen. */
  readonly timezone: string | null;
  /** The holder's panel language, or null when none was chosen. */
  readonly locale: string | null;
  /**
   * The Market's IANA zone (ADR-0005): a fallback only, for a holder with no zone of their own.
   * The admin and seller session answers carry it (the admin Orders list and the seller
   * dashboard read local days in it); the customer session answer leaves it out.
   */
  readonly marketTimezone: string;
  /** A customer's kept storefront look, or null when none was chosen (always null otherwise). */
  readonly appearance: StorefrontAppearance | null;
  /**
   * Whether the holder chose a password. False for a customer who signed up with an emailed code
   * or a sign-in provider and never set one: the buyer's Settings then offers "Set a password"
   * (the emailed link) instead of a change that asks for the current one. Customer answer only.
   */
  readonly passwordSet: boolean;
  /** The panel counts idle time from its own last request (8.6 row 9). */
  readonly session: {
    readonly idleTimeoutSeconds: number;
    /** ISO 8601, UTC. */
    readonly absoluteExpiresAt: string;
  };
}

export type DescribeActorFailure = { readonly code: 'access.denied' };

export interface DescribeActorDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly sessions: SessionRepository;
  readonly sellerAccess: SellerAccessRepository;
  readonly grants: RoleGrantReader;
  /** The resolver of `EFFECTIVE_KEY_RESOLVER`, the gate's (N-1). */
  readonly effectiveKeys: EffectiveKeyResolver;
  /** Slice 7b: whether the account's factor is active (8.1, 8.6). */
  readonly factors: SecondFactorRepository;
  /** The profile page's last sign-in. */
  readonly records: SignInRecordRepository;
  /** The Market's own zone, a fallback for a holder who chose none. */
  readonly policy: Pick<IdentityMarketPolicy, 'marketTimezone'>;
}

/**
 * Describes the calling actor (identity design 8.1, 8.6). Rule `own-resources`, allowed for a
 * seller that is not approved (5.2). Reads the account, the session, the account's role grant
 * (the gate's grant read: one probe of the assignment gives both the role id and the keys, from
 * one snapshot; Mojtaba N1) and, for a seller-side actor, its seller's access state, in one
 * read-only unit; the actor's ids come from the context, never from input.
 */
export class DescribeActor extends UseCase<
  Record<string, never>,
  ActorSummary,
  DescribeActorFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.describe-actor',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DescribeActorDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<ActorSummary, DescribeActorFailure>> {
    return describeActorOf(this.deps, context);
  }
}

/**
 * The summary of the calling actor (identity design 8.1, 8.6): the body of {@link DescribeActor},
 * shared with the agent's own summary (`DescribeAgent`, agents A2), which declares another rule.
 */
export async function describeActorOf(
  deps: DescribeActorDependencies,
  context: CallContext,
): Promise<Result<ActorSummary, DescribeActorFailure>> {
  const { market, actor } = context;
  if (actor.kind !== 'authenticated') return err({ code: 'access.denied' });
  const read = await deps.unitOfWork.run(
    market,
    async () =>
      ok({
        account: await deps.accounts.findById(market, actor.accountId),
        session: await deps.sessions.findById(market, actor.sessionId),
        grant: (await deps.grants.grantsOf(market, [actor.accountId])).get(actor.accountId) ?? null,
        seller:
          actor.sellerId === null ? null : await deps.sellerAccess.findById(market, actor.sellerId),
        factorActive: (await deps.factors.activeAmong(market, [actor.accountId])).has(
          actor.accountId,
        ),
        lastSignIn: await deps.records.latestSuccessBefore(
          market,
          actor.accountId,
          actor.sessionId,
        ),
      }),
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'access.denied' });
  const { account, session, seller, grant, factorActive, lastSignIn } = read.value;
  if (account === null || session === null || session.accountId !== actor.accountId) {
    return err({ code: 'access.denied' });
  }
  return ok({
    accountId: actor.accountId,
    population: actor.population,
    sellerId: actor.sellerId,
    roleId: grant?.roleId ?? null,
    permissionKeys: [
      ...deps.effectiveKeys({
        population: actor.population,
        accountId: actor.accountId,
        sellerId: actor.sellerId,
        grant,
      }),
    ].sort(),
    sellerAccessState: seller?.state.state ?? null,
    secondFactorActive: factorActive,
    lastSignInAt: lastSignIn === null ? null : lastSignIn.toString(),
    email: account.state.email.typed,
    displayName: account.state.displayName,
    timezone: account.state.timezone ?? null,
    locale: account.state.locale ?? null,
    marketTimezone: deps.policy.marketTimezone(market),
    appearance: account.state.appearance ?? null,
    passwordSet: account.hasPassword,
    session: {
      idleTimeoutSeconds: session.idleTimeoutSeconds,
      absoluteExpiresAt: session.absoluteExpiresAt.toString(),
    },
  });
}
