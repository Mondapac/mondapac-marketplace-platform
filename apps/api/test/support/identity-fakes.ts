import { InMemoryActingSessions } from './acting-sessions';
import { endActingSessions } from '../../src/modules/identity/application/acting/end-acting-sessions';
import { ACTING_SESSION_REPOSITORY } from '../../src/modules/identity/application/ports/acting-session.repository';
import { FakeRetentionPeriods } from './fake-retention-periods';
import {
  AGENT_ACCESS_READER,
  type AgentAccessReader,
} from '../../src/modules/identity/application/ports/agent-access.reader';
import {
  TEAM_ACCESS_REPOSITORY,
  type TeamAccessRepository,
  type TeamAccessStep,
} from '../../src/modules/identity/application/ports/team-access.repository';
import {
  AGENT_ACCESS_WRITER,
  AgentAccessPopulationError,
  type AgentAccessWriter,
} from '../../src/modules/identity/application/ports/agent-access.writer';
import type { AgentAccessStateCode } from '../../src/modules/identity/domain/agent-access';
import {
  EXTERNAL_IDENTITY_REPOSITORY,
  type ExternalIdentity,
  type ExternalIdentityRepository,
} from '../../src/modules/identity/application/ports/external-identity.repository';
import {
  SIGN_UP_SOURCE_REPOSITORY,
  type SignUpSourceRepository,
} from '../../src/modules/identity/application/ports/sign-up-source.repository';
import type { SignUpSource } from '../../src/modules/identity/domain/sign-up-source';
import type { SignInSwitchesBinding } from '../../src/modules/identity/contracts/sign-in-switches.binding';
import {
  SIGN_IN_METHOD_SWITCHES_PORT,
  type SignInMethodSwitches,
} from '../../src/modules/identity/application/ports/sign-in-method-switches';
import {
  SIGN_IN_PROVIDERS_PORT,
  type ProviderExchangeFailure,
  type ProviderIdentity,
  type SignInProviderName,
  type SignInProviders,
} from '../../src/modules/identity/application/ports/sign-in-providers';
import {
  ADMIN_ACCOUNT_READER,
  type AdminAccountReader,
} from '../../src/modules/identity/application/ports/admin-account-reader';
import {
  SELLER_TEAM_READER,
  type SellerTeamReader,
} from '../../src/modules/identity/application/ports/seller-team-reader';
import {
  SELLER_ACCOUNT_READER,
  type SellerAccountReader,
  type SellerAccountRecord,
} from '../../src/modules/identity/application/ports/seller-account-reader';
import { createHmac } from 'node:crypto';
import type { TestingModuleBuilder } from '@nestjs/testing';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type {
  AuditEntry,
  CallContext,
  Id,
  MarketContext,
  PendingEvent,
  Population,
  Result,
} from '@mondapac/shared-kernel';
import {
  REVIEWER_CANDIDATE_READER,
  type ReviewerCandidateReader,
} from '../../src/modules/identity/application/ports/access-reviewers';
import { EmailMarks } from '../../src/modules/identity/application/accounts/email-marks';
import {
  EMAIL_MARKS,
  type EmailMark,
  type EmailMarkRepository,
} from '../../src/modules/identity/application/ports/email-marks';
import { HmacEmailMarkKeys } from '../../src/modules/identity/infrastructure/email-marks/hmac-email-mark-keys';
import {
  ACCOUNT_REPOSITORY,
  AccountEmailTakenError,
  EMAIL_CHANGE_STORE,
  type AccountRepository,
  type EmailChangeNotice,
  type EmailChangeStore,
} from '../../src/modules/identity/application/ports/account.repository';
import {
  PASSWORD_HASHER,
  type PasswordHasher,
  type PasswordHasherBusy,
  type PasswordVerification,
} from '../../src/modules/identity/application/ports/password-hasher';
import type { RoleGrant } from '../../src/modules/identity/application/access/effective-keys';
import {
  ROLE_GRANT_READER,
  type RoleGrantReader,
} from '../../src/modules/identity/application/ports/role-grant-reader';
import {
  SESSION_REPOSITORY,
  type SessionForAuthentication,
  type SessionRepository,
} from '../../src/modules/identity/application/ports/session.repository';
import {
  CREDIT_CONFIRMATION_OUTCOMES,
  customerSignInResultOf,
  SIGN_IN_RECORD_REPOSITORY,
  type CustomerSignInQuery,
  type SignInRecord,
  type SignInRecordRepository,
} from '../../src/modules/identity/application/ports/sign-in-record.repository';
import {
  THROTTLE_REPOSITORY,
  type ThrottleCounter,
  type ThrottleRepository,
} from '../../src/modules/identity/application/ports/throttle.repository';
import {
  ONE_TIME_LINK_REPOSITORY,
  type OneTimeLinkRepository,
} from '../../src/modules/identity/application/ports/one-time-link.repository';
import { PURGED_APPLICATIONS } from '../../src/modules/identity/application/ports/purged-applications';
import {
  SELLER_ACCESS_REPOSITORY,
  type SellerAccessRepository,
} from '../../src/modules/identity/application/ports/seller-access.repository';
import {
  ACCESS_DECISION_REPOSITORY,
  AccessReasonIntegrityError,
  AccessReasonKeyUnavailableError,
  type AccessDecisionRepository,
  type StoredAccessDecision,
} from '../../src/modules/identity/application/ports/access-decision.repository';
import { REAPPLY_ALLOWANCE_REASON } from '../../src/modules/identity/infrastructure/sellers/prisma-reapply-allowance.repository';
import {
  REAPPLY_ALLOWANCE_REPOSITORY,
  type ReapplyAllowance,
  type ReapplyAllowanceRepository,
  type StoredReapplyAllowance,
} from '../../src/modules/identity/application/ports/reapply-allowance.repository';
import { ACCESS_DECISION_REASON } from '../../src/modules/identity/infrastructure/sellers/prisma-access-decision.repository';
import type { AccessDecisionState } from '../../src/modules/identity/domain/access-decision';
import {
  ROLE_ASSIGNMENT_REPOSITORY,
  ROLE_REPOSITORY,
  SELLER_MEMBERSHIP_REPOSITORY,
  type RoleAssignmentRepository,
  type RoleRepository,
  type SellerMembershipRepository,
} from '../../src/modules/identity/application/ports/seller-team.repository';
import {
  STEP_UP_REPOSITORY,
  type StepUpRepository,
} from '../../src/modules/identity/application/ports/step-up.repository';
import {
  INVITATION_REPOSITORY,
  InvitationAlreadyPendingError,
  type InvitationRepository,
} from '../../src/modules/identity/application/ports/invitation.repository';
import {
  SECOND_FACTOR_REPOSITORY,
  type SecondFactorRepository,
} from '../../src/modules/identity/application/ports/second-factor.repository';
import {
  SECOND_FACTOR_SECRETS,
  type SecondFactorSecrets,
} from '../../src/modules/identity/application/ports/second-factor-secrets';
import { SubjectKeySecondFactorSecrets } from '../../src/modules/identity/infrastructure/second-factor/subject-key-second-factor-secrets';
import {
  SubjectKeyIntegrityError,
  SubjectKeyMissingError,
  type SubjectKeyService,
} from '../../src/platform/subject-keys/subject-key-service';
import {
  ONE_TAP_TOKEN_REPOSITORY,
  type OneTapTicket,
  type OneTapTokenRepository,
} from '../../src/modules/identity/application/ports/one-tap-token.repository';
import {
  EMAIL_SIGN_IN_CODE_REPOSITORY,
  type EmailSignInCodeRepository,
} from '../../src/modules/identity/application/ports/email-sign-in-code.repository';
import {
  CREDIT_CONFIRMATION_REPOSITORY,
  type CreditConfirmationRepository,
} from '../../src/modules/identity/application/ports/credit-confirmation.repository';
import {
  CREDIT_SPEND_ACTION,
  type CreditConfirmationCode,
} from '../../src/modules/identity/domain/credit-confirmation';
import type { EmailSignInCode } from '../../src/modules/identity/domain/email-sign-in-code';
import {
  SELLER_SIGN_UP_REQUEST_REPOSITORY,
  type SellerSignUpRequestRepository,
} from '../../src/modules/identity/application/ports/seller-sign-up-request.repository';
import {
  SELLER_SIGN_UP_JOURNEY_REPOSITORY,
  type SellerSignUpJourneyRepository,
} from '../../src/modules/identity/application/ports/seller-sign-up-journey.repository';
import type { SellerSignUpProgress } from '../../src/modules/identity/contracts/seller-sign-up-journeys.facade';
import type { SellerSignUpRequest } from '../../src/modules/identity/domain/seller-sign-up-request';
import {
  SIGN_IN_CHALLENGE_REPOSITORY,
  type SignInChallengeRepository,
} from '../../src/modules/identity/application/ports/sign-in-challenge.repository';
import {
  Invitation,
  invitedRole,
  type InvitationState,
} from '../../src/modules/identity/domain/invitation';
import {
  SecondFactor,
  type SecondFactorState,
} from '../../src/modules/identity/domain/second-factor';
import type { SignInChallenge } from '../../src/modules/identity/domain/sign-in-challenge';
import { Account, type AccountState } from '../../src/modules/identity/domain/account';
import {
  Role,
  RoleAssignment,
  type RoleAssignmentState,
  type RoleState,
} from '../../src/modules/identity/domain/role';
import {
  SellerAccess,
  type SellerAccessState,
} from '../../src/modules/identity/domain/seller-access';
import {
  SellerMembership,
  type SellerMembershipState,
} from '../../src/modules/identity/domain/seller-membership';
import {
  OneTimeLink,
  type OneTimeLinkState,
} from '../../src/modules/identity/domain/one-time-link';
import type { Session } from '../../src/modules/identity/domain/session';
import {
  windowRestartBefore,
  type ThrottleReservation,
} from '../../src/modules/identity/domain/throttle';
import { AUDIT_WRITER, type AuditWriter } from '../../src/platform/audit/audit-writer';
import type { SecurityEventInput } from '../../src/platform/security-events/security-event-catalogue';
import {
  SECURITY_EVENTS,
  type SecurityEvents,
} from '../../src/platform/security-events/security-events';
import { OUTBOX_WRITER, type OutboxWriter } from '../../src/platform/events/outbox-writer';
import {
  MAIL_TRANSPORT,
  type MailMessage,
  type MailTransport,
} from '../../src/platform/mail/mail-transport';
import { StaleAggregateError } from '../../src/platform/unit-of-work/errors';
import { UNIT_OF_WORK, type UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import {
  LEGAL_TOPIC_GATE,
  type LegalTopicGate,
} from '../../src/platform/market-config/legal-topics';
import { SELLER_SIGN_UP_SWITCH } from '../../src/platform/market-config/seller-sign-up-switch';
import { SYSTEM_REQUEST_RECORDER } from '../../src/platform/change-review/change-review';
import { fakeRunOnce } from './fake-run-once';
import { RecordingReview } from './system-request-fakes';

// In-memory fakes of identity's database ports, for the HTTP suites of `pnpm test` (no
// database). Units are not isolated: `run` calls `work` once. The fakes keep the rules the
// suites depend on (unique keys, the throttle windows of data design 3.5); the PostgreSQL
// behaviour itself is covered by test/db/.

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

/** A fake PHC string: `fake$<password>`; verify compares the password. */
export const fakeHashOf = (password: string): string => `$argon2id$v=19$fake$${password}`;

/** As the adapters read it: registered and not erased. */
function isRegisteredSeller(state: SellerAccessState): boolean {
  return SellerAccess.restore(state).isRegistered;
}

export class IdentityFakes {
  readonly accounts = new Map<string, AccountState>();
  readonly sessions = new Map<string, { session: Session; tokenHash: string }>();
  /** The `sessionsInvalidatedAt` of each account (M-585-1), by account id. */
  readonly sessionsInvalidatedAt = new Map<string, Temporal.Instant>();
  readonly throttles = new Map<string, ThrottleReservation & { accountKey: string | null }>();
  readonly records: (SignInRecord & { marketId: string })[] = [];
  readonly events: PendingEvent[] = [];
  /** Audit entries recorded through identity's writer, with the actor kind and Market. */
  readonly audits: (AuditEntry & { actor: string; marketId: string })[] = [];
  readonly links = new Map<string, OneTimeLinkState>();
  readonly sellerAccess = new Map<string, SellerAccessState>();
  /** `identity.agent_access` by account id (ADR-0045 decision 5). */
  readonly agentAccess = new Map<
    string,
    { readonly marketId: string; readonly state: AgentAccessStateCode }
  >();
  readonly memberships = new Map<string, SellerMembershipState>();
  readonly roles = new Map<string, RoleState>();
  /** The team access revisions stores reached (`identity.seller_team_access`), oldest first. */
  readonly teamAccessSteps: (TeamAccessStep & { readonly marketId: string })[] = [];
  readonly assignments = new Map<string, RoleAssignmentState>();
  /** Second factors by account id (slice 7). */
  readonly factors = new Map<string, SecondFactorState>();
  /** Sign-in challenges by id, with the hex of their token hash (slice 7). */
  readonly challenges = new Map<string, { challenge: SignInChallenge; tokenHash: string }>();
  readonly invitations = new Map<string, InvitationState>();
  /**
   * Sign-in code requests by "market|email" (buyer sign-in phase 1), with the hex of their
   * browser-token hash and code hash.
   */
  readonly emailCodes = new Map<
    string,
    { code: EmailSignInCode; browserTokenHash: string; codeHash: string | null }
  >();
  /** Seller sign-up requests by "market|email" (ADR-0071 decision 6), with their hashes in hex. */
  readonly sellerSignUps = new Map<
    string,
    { request: SellerSignUpRequest; holder: string; codeHash: string | null }
  >();
  /** How far seller sign-ups got (seller sign-up 4.2), by the id of their current request. */
  readonly sellerSignUpJourneys = new Map<string, SellerSignUpProgress & { marketId: string }>();
  /** Credit confirmation codes by id (marketing 3.1e), and when an account's sign-in changed. */
  readonly creditCodes = new Map<
    string,
    { code: CreditConfirmationCode; codeHash: string | null }
  >();
  readonly signInChanges = new Map<string, Temporal.Instant>();
  /** The invitations whose acceptance lock was taken, in order (Hassan M2). */
  readonly invitationLocks: string[] = [];
  /** Seller step-up rules by "market|seller|action", and proofs by "market|session|action". */
  readonly stepUpPolicies = new Map<string, { required: boolean; updatedAt: Temporal.Instant }>();
  readonly stepUpProofs = new Map<string, Temporal.Instant>();
  /** The subject of a proof that was given for one, by the proof's key. */
  readonly stepUpSubjects = new Map<string, string>();
  /**
   * Access decisions by id (slice 9), as stored: the reason only as the fake ciphertext, under
   * the seller's key; the clear reason is never kept here.
   */
  readonly decisions = new Map<
    string,
    { readonly state: Omit<AccessDecisionState, 'reason'>; readonly cipher: string | null }
  >();
  /** One more application (sellers design R-7), as stored: the reason only as the ciphertext. */
  readonly reapplyAllowances: (Omit<ReapplyAllowance, 'reason'> & {
    readonly marketId: string;
    readonly cipher: string;
  })[] = [];
  /** Subject keys created and destroyed, by subject id (accounts and sellers). */
  readonly subjectKeys = new Map<string, 'live' | 'destroyed'>();
  /** Every account whose credential lock was taken, in order (N1). */
  readonly credentialLocks: string[] = [];
  /** Every seller whose access row was locked by a session-opening unit, in order (item H). */
  readonly sellerLocks: string[] = [];
  /** Mails the fake transport accepted, in order. */
  readonly mails: MailMessage[] = [];
  /** Makes the fake transport refuse every send. */
  mailDown = false;
  hashed = 0;
  verified = 0;
  busy = false;
  /** Makes every correct verification ask for a re-hash (older parameters). */
  needsRehash = false;
  /** Makes the reservation unit fail, as an unreachable counter table would. */
  throttlesDown = false;
  /** Provider identities (social sign-in) by "market|provider|subject". */
  readonly externalIdentities = new Map<string, ExternalIdentity & { marketId: string }>();
  /** One Tap: used nonces and confirm tickets by "market|hash". */
  readonly oneTapNonces = new Map<string, Temporal.Instant>();
  readonly oneTapTickets = new Map<string, OneTapTicket>();
  /** Where accounts were created, by `market|account`. */
  readonly signUpSources = new Map<string, SignUpSource & { day: string }>();
  /**
   * The fake sign-in provider: off unless a test configures it; `identity` is who the next code
   * exchange returns, `failure` makes it fail; every exchange is recorded.
   */
  readonly provider: {
    /** Which provider it stands for; Google unless a test says Facebook. */
    name: SignInProviderName;
    configured: boolean;
    /** The admin's switch of the provider (Settings › Buyer sign-in); on by default. */
    switchedOn: boolean;
    identity: ProviderIdentity;
    failure: ProviderExchangeFailure | null;
    /** Runs during an exchange: what happens while the provider answers. */
    onExchange: (() => void) | null;
    readonly exchanges: { code: string; codeVerifier: string; nonce: string }[];
    /** The recorded legal answer on One Tap; closed unless a test opens it. */
    oneTap: boolean;
    /** Every One Tap credential the fake was asked to verify, with the nonce it had to carry. */
    readonly credentials: { credential: string; nonce: string }[];
  } = {
    name: 'google',
    configured: false,
    switchedOn: true,
    identity: { subject: 'google-sub-1', email: 'shopper@example.com', emailVerified: true },
    failure: null,
    onExchange: null,
    exchanges: [],
    oneTap: false,
    credentials: [],
  };

  /** The Seller sign-up switch of every Market; these tests create sellers through sign-up. */
  sellerSignUpOpen = true;
  readonly signUpSwitch = { isOpen: () => Promise.resolve(this.sellerSignUpOpen) };

  /** Sellers whose application `sellers` has purged; it binds the real answer to nothing here. */
  readonly purgedSellers = new Set<string>();
  readonly purgedApplications = {
    wasPurged: (_context: CallContext, sellerId: Id<'Seller'>) =>
      Promise.resolve(this.purgedSellers.has(sellerId)),
    bind: () => undefined,
  };

  reset(): void {
    this.purgedSellers.clear();
    this.sellerSignUpOpen = true;
    this.externalIdentities.clear();
    this.signUpSources.clear();
    this.provider.name = 'google';
    this.provider.configured = false;
    this.provider.switchedOn = true;
    this.provider.identity = {
      subject: 'google-sub-1',
      email: 'shopper@example.com',
      emailVerified: true,
    };
    this.provider.failure = null;
    this.provider.onExchange = null;
    this.provider.exchanges.length = 0;
    this.provider.oneTap = false;
    this.provider.credentials.length = 0;
    this.oneTapNonces.clear();
    this.oneTapTickets.clear();
    this.accounts.clear();
    this.emailChangeNotices.clear();
    this.emailMarkRows.length = 0;
    this.sessions.clear();
    this.throttles.clear();
    this.records.length = 0;
    this.events.length = 0;
    this.audits.length = 0;
    this.review.reset();
    this.links.clear();
    this.sellerAccess.clear();
    this.agentAccess.clear();
    this.memberships.clear();
    this.roles.clear();
    this.teamAccessSteps.length = 0;
    this.assignments.clear();
    this.subjectKeys.clear();
    this.factors.clear();
    this.challenges.clear();
    this.emailCodes.clear();
    this.sellerSignUps.clear();
    this.sellerSignUpJourneys.clear();
    this.creditCodes.clear();
    this.signInChanges.clear();
    this.invitations.clear();
    this.stepUpPolicies.clear();
    this.stepUpProofs.clear();
    this.stepUpSubjects.clear();
    this.decisions.clear();
    this.reapplyAllowances.length = 0;
    this.credentialLocks.length = 0;
    this.sellerLocks.length = 0;
    this.mails.length = 0;
    this.mailDown = false;
    this.inbox.clear();
    this.hashed = 0;
    this.verified = 0;
    this.busy = false;
    this.needsRehash = false;
    this.throttlesDown = false;
  }

  /** Stores an account directly, as a test fixture. */
  seedAccount(state: AccountState): void {
    this.accounts.set(state.id, state);
  }

  /** Stores a seller access directly, as a test fixture. */
  seedSellerAccess(state: SellerAccessState): void {
    this.sellerAccess.set(state.sellerId, state);
  }

  /** Stores a membership directly, as a test fixture. */
  seedMembership(state: SellerMembershipState): void {
    this.memberships.set(state.id, state);
  }

  /** Stores a role directly, as a test fixture. */
  seedRole(state: RoleState): void {
    this.roles.set(state.id, state);
  }

  /** Stores an assignment directly, as a test fixture (admin fixture accounts: tests only). */
  seedAssignment(state: RoleAssignmentState): void {
    this.assignments.set(state.id, state);
  }

  /** The inbox of identity's handlers: `(Market, eventId, subscriber)` keys. */
  readonly inbox = new Set<string>();

  readonly unitOfWork: UnitOfWork = {
    run: <T, E>(_market: MarketContext, work: () => Promise<Result<T, E>>) => work(),
    runOnce: fakeRunOnce(this.inbox),
  };

  readonly accountRepository: AccountRepository = {
    findByEmail: (market: MarketContext, population: Population, email: string) => {
      const state = [...this.accounts.values()].find(
        (a) =>
          a.marketId === market.marketId &&
          a.population === population &&
          a.email.normalized === email,
      );
      return Promise.resolve(state === undefined ? null : Account.restore(state));
    },
    findById: (market: MarketContext, id: Id<'Account'>) => {
      const state = this.accounts.get(id);
      return Promise.resolve(
        state === undefined || state.marketId !== market.marketId ? null : Account.restore(state),
      );
    },
    firstInPopulation: (market: MarketContext, population: Population, limit: number) =>
      Promise.resolve(
        [...this.accounts.values()]
          .filter((a) => a.marketId === market.marketId && a.population === population)
          .sort((a, b) => (a.id < b.id ? -1 : 1))
          .slice(0, limit)
          .map((a) => ({ id: a.id, status: a.status })),
      ),
    existsInPopulation: (market: MarketContext, population: Population) =>
      Promise.resolve(
        [...this.accounts.values()].some(
          (a) => a.marketId === market.marketId && a.population === population,
        ),
      ),
    searchCustomerIdsByName: (
      market: MarketContext,
      term: string,
      limit: number,
      emailNormalized: string | null = null,
    ) =>
      Promise.resolve(
        [...this.accounts.values()]
          .filter(
            (state) =>
              state.marketId === market.marketId &&
              state.population === 'customer' &&
              ((state.displayName !== null &&
                state.displayName.toLowerCase().includes(term.toLowerCase())) ||
                (emailNormalized !== null && state.email.normalized === emailNormalized)),
          )
          .map((state) => state.id)
          .sort()
          .slice(0, limit),
      ),
    customerSummaries: (market: MarketContext, ids: readonly Id<'Account'>[]) =>
      Promise.resolve(
        ids.flatMap((id) => {
          const state = this.accounts.get(id);
          return state === undefined ||
            state.marketId !== market.marketId ||
            state.population !== 'customer'
            ? []
            : [{ id, displayName: state.displayName, email: state.email.typed }];
        }),
      ),
    customerDirectoryRows: (market: MarketContext, ids: readonly Id<'Account'>[]) =>
      Promise.resolve(
        ids.flatMap((id) => {
          const state = this.accounts.get(id);
          return state === undefined ||
            state.marketId !== market.marketId ||
            state.population !== 'customer'
            ? []
            : [
                {
                  id,
                  email: state.email.normalized,
                  displayName: state.displayName,
                  status: 'active' as const,
                  emailVerifiedAt: null,
                  signedUpAt: state.signedUpAt,
                },
              ];
        }),
      ),
    customerDirectoryPage: () => Promise.resolve([]),
    customerSharesAddressWithAdmin: () => Promise.resolve(false),
    customerSharesAddressWithSellerMember: () => Promise.resolve(false),
    sellersSharingAddressWithCustomer: () => Promise.resolve([]),
    customerAccountsTiedToStaff: () => Promise.resolve([]),
    customerStatus: (market: MarketContext, id: Id<'Account'>) => {
      const state = this.accounts.get(id);
      return Promise.resolve(
        state === undefined || state.marketId !== market.marketId || state.population !== 'customer'
          ? null
          : state.status,
      );
    },
    lockCredential: (market: MarketContext, id: Id<'Account'>) => {
      const state = this.accounts.get(id);
      this.credentialLocks.push(id);
      return Promise.resolve(state !== undefined && state.marketId === market.marketId);
    },
    add: (_market: MarketContext, account: Account) => {
      this.subjectKeys.set(account.state.id, 'live');
      this.accounts.set(account.state.id, account.state);
      return Promise.resolve(ok(undefined));
    },
    save: (_market: MarketContext, account: Account) => {
      // As the repository: the stored version must be the one read (StaleAggregateError).
      if (account.state.version === account.persistedVersion) return Promise.resolve();
      const stored = this.accounts.get(account.state.id);
      if (stored === undefined || stored.version !== account.persistedVersion) {
        return Promise.reject(new StaleAggregateError('account', account.state.id));
      }
      // As the unique key on (market, population, email_normalized).
      const { marketId, population, email } = account.state;
      if (
        [...this.accounts.values()].some(
          (other) =>
            other.id !== account.state.id &&
            other.marketId === marketId &&
            other.population === population &&
            other.email.normalized === email.normalized,
        )
      ) {
        return Promise.reject(new AccountEmailTakenError(account.state.id));
      }
      this.accounts.set(account.state.id, account.state);
      return Promise.resolve();
    },
    unverifiedSignedUpBefore: (market, before, limit) =>
      Promise.resolve(
        [...this.accounts.values()]
          .filter(
            (a) =>
              a.marketId === market.marketId &&
              a.emailVerifiedAt === null &&
              Temporal.Instant.compare(a.signedUpAt, before) < 0,
          )
          .sort((a, b) => Temporal.Instant.compare(a.signedUpAt, b.signedUpAt))
          .slice(0, limit)
          .map((a) => a.id),
      ),
    remove: (_market: MarketContext, account: Account) => {
      const id = account.state.id;
      // As the RESTRICT foreign keys: the caller removed the membership and assignment first.
      if (
        [...this.memberships.values()].some((m) => m.accountId === id) ||
        [...this.assignments.values()].some((a) => a.accountId === id)
      ) {
        return Promise.reject(new Error('a membership or an assignment still refers to it'));
      }
      this.subjectKeys.set(id, 'destroyed');
      this.accounts.delete(id);
      for (const [sessionId, s] of this.sessions) {
        if (s.session.accountId === id) this.sessions.delete(sessionId);
      }
      for (const [id, link] of this.links) {
        if (link.accountId === account.state.id) this.links.delete(id);
      }
      return Promise.resolve();
    },
  };

  /** The SQL narrowing of the reviewer read (identity design 8.7), over the fake accounts. */
  readonly reviewerCandidateReader: ReviewerCandidateReader = {
    activeVerifiedAdmins: (market, limit) =>
      Promise.resolve(
        [...this.accounts.values()]
          .filter(
            (a) =>
              a.marketId === market.marketId &&
              a.population === 'admin' &&
              a.status === 'active' &&
              a.emailVerifiedAt !== null,
          )
          .sort((a, b) => (a.id < b.id ? -1 : 1))
          .slice(0, limit)
          .map((a) => ({ accountId: a.id, email: a.email.typed })),
      ),
  };

  /** The admin team list's account read (slice 8c), over the fake accounts. */
  readonly adminAccountReader: AdminAccountReader = {
    adminAccounts: (market, after, limit) =>
      Promise.resolve(
        [...this.accounts.values()]
          .filter(
            (a) =>
              a.marketId === market.marketId &&
              a.population === 'admin' &&
              (after === null || a.id > after),
          )
          .sort((a, b) => (a.id < b.id ? -1 : 1))
          .slice(0, limit)
          .map((a) => ({
            accountId: a.id,
            email: a.email.typed,
            displayName: a.displayName,
            status: a.status,
          })),
      ),
  };

  /** The seller team list's member read (slice 11), over the fake accounts and memberships. */
  readonly sellerTeamReader: SellerTeamReader = {
    activeMembers: (market, sellerId, after, limit) =>
      Promise.resolve(
        [...this.accounts.values()]
          .filter(
            (a) =>
              a.marketId === market.marketId &&
              a.population === 'seller' &&
              (after === null || a.id > after) &&
              [...this.memberships.values()].some(
                (m) =>
                  m.marketId === market.marketId &&
                  m.accountId === a.id &&
                  m.sellerId === sellerId &&
                  m.state === 'active',
              ),
          )
          .sort((a, b) => (a.id < b.id ? -1 : 1))
          .slice(0, limit)
          .map((a) => ({ accountId: a.id, email: a.email.typed, displayName: a.displayName })),
      ),
  };

  /**
   * The Seller Owner of a seller in the fakes, by the rule of `readSellerPeople`: an active
   * member of the seller population whose role is the seller system role (slice 9b).
   */
  private ownerOf(marketId: string, sellerId: string, verified: boolean) {
    const owners = [...this.memberships.values()]
      .filter((m) => m.marketId === marketId && m.sellerId === sellerId && m.state === 'active')
      .map((m) => this.accounts.get(m.accountId))
      .filter((account): account is AccountState => {
        if (account === undefined || account.marketId !== marketId) return false;
        if (account.population !== 'seller') return false;
        if (verified && account.emailVerifiedAt === null) return false;
        const assignment = [...this.assignments.values()].find(
          (a) => a.marketId === marketId && a.accountId === account.id,
        );
        const role = assignment === undefined ? undefined : this.roles.get(assignment.roleId);
        return role !== undefined && role.kind === 'system' && role.scope === 'seller';
      })
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    return owners[0] ?? null;
  }

  private sellerRecord(state: SellerAccessState, verified: boolean): SellerAccountRecord {
    const owner = this.ownerOf(state.marketId, state.sellerId, verified);
    return {
      sellerId: state.sellerId,
      origin: state.origin,
      state: state.state,
      stateChangedAt: state.stateChangedAt,
      reapplyCount: state.reapplyCount,
      extraReapply: state.extraReapply ?? false,
      owner:
        owner === null
          ? null
          : {
              accountId: owner.id,
              email: owner.email.typed,
              displayName: owner.displayName,
              emailVerified: owner.emailVerifiedAt !== null,
            },
    };
  }

  /** The admin seller list's and `sellerAccountSummaries`' read (slice 9b), over the fakes. */
  readonly sellerAccountReader: SellerAccountReader = {
    ownedSellers: (market, query) =>
      Promise.resolve(
        [...this.sellerAccess.values()]
          .filter(
            (a) =>
              a.marketId === market.marketId &&
              isRegisteredSeller(a) &&
              (query.state === null || a.state === query.state) &&
              (query.sellerIds === null || query.sellerIds.includes(a.sellerId)) &&
              (query.after === null || a.sellerId > query.after) &&
              this.ownerOf(a.marketId, a.sellerId, true) !== null &&
              (query.ownerAccountId === null ||
                this.ownerOf(a.marketId, a.sellerId, true)?.id === query.ownerAccountId),
          )
          .sort((a, b) => (a.sellerId < b.sellerId ? -1 : 1))
          .slice(0, query.limit)
          .map((a) => this.sellerRecord(a, true)),
      ),
    summariesOf: (market, sellerIds) =>
      Promise.resolve(
        [...this.sellerAccess.values()]
          .filter(
            (a) =>
              a.marketId === market.marketId &&
              isRegisteredSeller(a) &&
              sellerIds.includes(a.sellerId),
          )
          .map((a) => this.sellerRecord(a, false)),
      ),
    sellerIdsInState: (market, query) =>
      Promise.resolve(
        [...this.sellerAccess.values()]
          .filter(
            (a) =>
              a.marketId === market.marketId &&
              isRegisteredSeller(a) &&
              a.state === query.state &&
              (query.reapply === null ||
                (a.reapplyCount >= query.reapply.limit && a.extraReapply !== true) ===
                  query.reapply.reapplyLimitReached) &&
              (query.before === null || a.sellerId < query.before),
          )
          .map((a) => a.sellerId)
          .sort((a, b) => (a < b ? 1 : -1))
          .slice(0, query.limit),
      ),
    rejectedAtLimit: (market, limit) =>
      Promise.resolve(
        [...this.sellerAccess.values()].filter(
          (a) =>
            a.marketId === market.marketId &&
            isRegisteredSeller(a) &&
            a.state === 'rejected' &&
            a.reapplyCount >= limit &&
            a.extraReapply !== true,
        ).length,
      ),
    stateCounts: (market) => {
      const counts = { pending: 0, approved: 0, rejected: 0, suspended: 0 };
      for (const a of this.sellerAccess.values()) {
        if (a.marketId === market.marketId && isRegisteredSeller(a)) counts[a.state] += 1;
      }
      return Promise.resolve(counts);
    },
    lastActivityOf: (market, sellerIds) =>
      Promise.resolve(
        [...this.sellerAccess.values()].flatMap((a) =>
          a.marketId === market.marketId && isRegisteredSeller(a) && sellerIds.includes(a.sellerId)
            ? [{ sellerId: a.sellerId, state: a.state, lastActivityAt: a.stateChangedAt }]
            : [],
        ),
      ),
    statesNotRejected: (market) =>
      Promise.resolve(
        [...this.sellerAccess.values()].flatMap((a) =>
          a.marketId === market.marketId && isRegisteredSeller(a) && a.state !== 'rejected'
            ? [{ sellerId: a.sellerId, state: a.state, stateChangedAt: a.stateChangedAt }]
            : [],
        ),
      ),
    sellersOfAddress: (market, emailNormalized) => {
      const account = [...this.accounts.values()].find(
        (a) =>
          a.marketId === market.marketId &&
          a.population === 'seller' &&
          a.email.normalized === emailNormalized,
      );
      if (account === undefined) return Promise.resolve(null);
      return Promise.resolve({
        accountId: account.id,
        sellerIds: [...this.memberships.values()]
          .filter(
            (m) =>
              m.marketId === market.marketId && m.accountId === account.id && m.state === 'active',
          )
          .map((m) => m.sellerId)
          .sort(),
      });
    },
    ownerlessSellers: (market, query) =>
      Promise.resolve(
        [...this.sellerAccess.values()]
          .filter(
            (a) =>
              a.marketId === market.marketId &&
              isRegisteredSeller(a) &&
              a.origin === 'invitation' &&
              (query.after === null || a.sellerId > query.after) &&
              ![...this.memberships.values()].some(
                (m) => m.marketId === a.marketId && m.sellerId === a.sellerId,
              ) &&
              ![...this.invitations.values()].some(
                (i) =>
                  i.marketId === a.marketId &&
                  i.kind === 'seller-owner' &&
                  i.state === 'pending' &&
                  i.sellerId === a.sellerId,
              ),
          )
          .sort((a, b) => (a.sellerId < b.sellerId ? -1 : 1))
          .slice(0, query.limit)
          .map((a) => ({
            sellerId: a.sellerId,
            state: a.state,
            stateChangedAt: a.stateChangedAt,
            createdAt: a.createdAt,
          })),
      ),
    openOwnerInvitations: (market, query) =>
      Promise.resolve(
        [...this.invitations.values()]
          .filter(
            (i) =>
              i.marketId === market.marketId &&
              i.kind === 'seller-owner' &&
              i.state === 'pending' &&
              i.sellerId !== null &&
              (query.emailNormalized === null || i.email?.normalized === query.emailNormalized) &&
              (query.after === null || i.id > query.after),
          )
          .sort((a, b) => (a.id < b.id ? -1 : 1))
          .slice(0, query.limit)
          .map((i) => ({
            id: i.id,
            sellerId: i.sellerId!,
            state: 'pending' as const,
            email: i.email?.typed ?? '',
            displayName: i.displayName,
            invitedByAccountId: i.invitedByAccountId,
            expiresAt: i.expiresAt,
            createdAt: i.createdAt,
          })),
      ),
  };

  readonly sellerAccessRepository: SellerAccessRepository = {
    lockForSession: (market, sellerId) => {
      const state = this.sellerAccess.get(sellerId);
      this.sellerLocks.push(sellerId);
      return Promise.resolve(state !== undefined && state.marketId === market.marketId);
    },
    findById: (market, sellerId) => {
      const state = this.sellerAccess.get(sellerId);
      return Promise.resolve(
        state === undefined || state.marketId !== market.marketId
          ? null
          : SellerAccess.restore(state),
      );
    },
    findRegistered: (market, sellerIds) =>
      Promise.resolve(
        sellerIds.flatMap((id) => {
          const state = this.sellerAccess.get(id);
          return state === undefined ||
            state.marketId !== market.marketId ||
            !isRegisteredSeller(state)
            ? []
            : [SellerAccess.restore(state)];
        }),
      ),
    listRegistered: (market, after, limit) =>
      Promise.resolve(
        [...this.sellerAccess.values()]
          .filter(
            (a) =>
              a.marketId === market.marketId &&
              isRegisteredSeller(a) &&
              (after === null || a.sellerId > after),
          )
          .sort((a, b) => (a.sellerId < b.sellerId ? -1 : 1))
          .slice(0, limit)
          .map((a) => ({ sellerId: a.sellerId, origin: a.origin })),
      ),
    add: (_market, access) => {
      this.subjectKeys.set(access.state.sellerId, 'live');
      this.sellerAccess.set(access.state.sellerId, access.state);
      return Promise.resolve();
    },
    save: (_market, access) => {
      if (access.state.version === access.persistedVersion) return Promise.resolve();
      const stored = this.sellerAccess.get(access.state.sellerId);
      if (stored === undefined || stored.version !== access.persistedVersion) {
        return Promise.reject(new StaleAggregateError('seller-access', access.state.sellerId));
      }
      this.sellerAccess.set(access.state.sellerId, access.state);
      return Promise.resolve();
    },
    removeUnregistered: (_market, access) => {
      const stored = this.sellerAccess.get(access.state.sellerId);
      if (
        stored === undefined ||
        stored.version !== access.persistedVersion ||
        stored.registeredAt !== null
      ) {
        return Promise.reject(new StaleAggregateError('seller-access', access.state.sellerId));
      }
      this.subjectKeys.set(access.state.sellerId, 'destroyed');
      this.sellerAccess.delete(access.state.sellerId);
      return Promise.resolve();
    },
    saveErased: (_market, access) => {
      const stored = this.sellerAccess.get(access.state.sellerId);
      if (stored === undefined || stored.version !== access.persistedVersion) {
        return Promise.reject(new StaleAggregateError('seller-access', access.state.sellerId));
      }
      this.subjectKeys.set(access.state.sellerId, 'destroyed');
      this.sellerAccess.set(access.state.sellerId, access.state);
      return Promise.resolve();
    },
  };

  /** The decisions of slice 9, their reasons through the fake subject keys (as the adapter). */
  readonly decisionRepository: AccessDecisionRepository = {
    add: async (market, decision) => {
      const { reason, ...state } = decision.state;
      let cipher: string | null = null;
      if (reason !== null) {
        const sealed = await this.subjectKeyService.encrypt(
          market,
          state.sellerId,
          ACCESS_DECISION_REASON,
          reason,
        );
        if (!sealed.ok) throw new AccessReasonKeyUnavailableError();
        cipher = sealed.value;
      }
      if (this.decisions.has(state.id)) throw new Error('access_decisions_pkey');
      this.decisions.set(state.id, { state, cipher });
    },
    findById: async (market, id) => {
      const stored = this.decisions.get(id);
      return stored === undefined || stored.state.marketId !== market.marketId
        ? null
        : this.readDecision(market, stored);
    },
    wasEverApproved: (market, sellerId) =>
      Promise.resolve(
        [...this.decisions.values()].some(
          ({ state }) =>
            state.marketId === market.marketId &&
            state.sellerId === sellerId &&
            state.decision !== 'rejected',
        ),
      ),
    latestOf: async (market, sellerId) => {
      const latest = [...this.decisions.values()]
        .filter((d) => d.state.marketId === market.marketId && d.state.sellerId === sellerId)
        .sort(
          (a, b) =>
            Temporal.Instant.compare(b.state.decidedAt, a.state.decidedAt) ||
            (a.state.id < b.state.id ? 1 : -1),
        )[0];
      return latest === undefined ? null : this.readDecision(market, latest);
    },
    historyOf: async (market, sellerId, limit) => {
      const rows = [...this.decisions.values()]
        .filter((d) => d.state.marketId === market.marketId && d.state.sellerId === sellerId)
        .sort(
          (a, b) =>
            Temporal.Instant.compare(b.state.decidedAt, a.state.decidedAt) ||
            (a.state.id < b.state.id ? 1 : -1),
        )
        .slice(0, limit);
      const read: StoredAccessDecision[] = [];
      for (const row of rows) read.push(await this.readDecision(market, row));
      return read;
    },
    stepsOf: (market, sellerIds) =>
      Promise.resolve(
        [...this.decisions.values()]
          .filter(
            ({ state }) => state.marketId === market.marketId && sellerIds.includes(state.sellerId),
          )
          .sort(
            (a, b) =>
              Temporal.Instant.compare(a.state.decidedAt, b.state.decidedAt) ||
              (a.state.id < b.state.id ? -1 : 1),
          )
          .map(({ state: { sellerId, decision, decidedAt } }) => ({
            sellerId,
            decision,
            decidedAt,
          })),
      ),
    findByBasis: (market, basisIds) =>
      Promise.resolve(
        [...this.decisions.values()]
          .filter(
            (d) =>
              d.state.marketId === market.marketId &&
              d.state.basisId !== null &&
              basisIds.includes(d.state.basisId),
          )
          .map(({ state }) => ({
            id: state.id,
            sellerId: state.sellerId,
            decision: state.decision,
            basisId: state.basisId!,
            decidedAt: state.decidedAt,
          })),
      ),
  };

  readonly reapplyAllowanceRepository: ReapplyAllowanceRepository = {
    add: async (market, { reason, ...allowance }) => {
      const sealed = await this.subjectKeyService.encrypt(
        market,
        allowance.sellerId,
        REAPPLY_ALLOWANCE_REASON,
        reason,
      );
      if (!sealed.ok) throw new Error('reapply-allowance: no key');
      this.reapplyAllowances.push({
        ...allowance,
        marketId: market.marketId,
        cipher: sealed.value,
      });
    },
    listOf: async (market, sellerId, limit) => {
      const read: StoredReapplyAllowance[] = [];
      for (const { cipher, marketId, ...row } of [...this.reapplyAllowances].reverse()) {
        if (marketId !== market.marketId || row.sellerId !== sellerId) continue;
        const opened = await this.subjectKeyService.decrypt(
          market,
          sellerId,
          REAPPLY_ALLOWANCE_REASON,
          cipher,
        );
        read.push({ ...row, reason: opened.ok ? opened.value : null });
      }
      return read.slice(0, limit);
    },
  };

  private async readDecision(
    market: MarketContext,
    stored: { readonly state: Omit<AccessDecisionState, 'reason'>; readonly cipher: string | null },
  ): Promise<StoredAccessDecision> {
    const { state, cipher } = stored;
    let reason: string | null = null;
    let reasonErased = false;
    if (cipher !== null) {
      const opened = await this.subjectKeyService
        .decrypt(market, state.sellerId, ACCESS_DECISION_REASON, cipher)
        .catch((error: unknown) => {
          // As the adapter: the service's integrity failure is the port's.
          if (error instanceof SubjectKeyIntegrityError) {
            throw new AccessReasonIntegrityError(error.reason);
          }
          throw error;
        });
      if (opened.ok) reason = opened.value;
      else reasonErased = true;
    }
    return {
      id: state.id,
      sellerId: state.sellerId,
      decision: state.decision,
      reason,
      reasonErased,
      basisId: state.basisId,
      decidedByAccountId: state.decidedByAccountId,
      decidedAt: state.decidedAt,
    };
  }

  readonly membershipRepository: SellerMembershipRepository = {
    findActiveByAccount: (market, accountId) => {
      const state = [...this.memberships.values()].find(
        (m) => m.marketId === market.marketId && m.accountId === accountId && m.state === 'active',
      );
      return Promise.resolve(state === undefined ? null : SellerMembership.restore(state));
    },
    findAllByAccount: (market, accountId) =>
      Promise.resolve(
        [...this.memberships.values()]
          .filter((m) => m.marketId === market.marketId && m.accountId === accountId)
          .map((m) => SellerMembership.restore(m)),
      ),
    activeMembersOf: (market, sellerId) =>
      Promise.resolve(
        [...this.memberships.values()]
          .filter(
            (m) =>
              m.marketId === market.marketId && m.sellerId === sellerId && m.state === 'active',
          )
          .map((m) => m.accountId)
          .sort(),
      ),
    findAllBySeller: (market, sellerId) =>
      Promise.resolve(
        [...this.memberships.values()]
          .filter((m) => m.marketId === market.marketId && m.sellerId === sellerId)
          .map((m) => SellerMembership.restore(m)),
      ),
    sellerHasMembers: (market, sellerId) =>
      Promise.resolve(
        [...this.memberships.values()].some(
          (m) => m.marketId === market.marketId && m.sellerId === sellerId,
        ),
      ),
    add: (_market, membership) => {
      const state = membership.state;
      const active = [...this.memberships.values()].some(
        (m) =>
          m.marketId === state.marketId && m.accountId === state.accountId && m.state === 'active',
      );
      if (active && state.state === 'active') {
        return Promise.reject(new Error('seller_memberships_market_id_account_id_active_key'));
      }
      this.memberships.set(state.id, state);
      return Promise.resolve();
    },
    save: (_market, membership) => {
      const state = membership.state;
      if (state.version === membership.persistedVersion) return Promise.resolve();
      if (this.memberships.get(state.id)?.version !== membership.persistedVersion) {
        return Promise.reject(new StaleAggregateError('seller-membership', state.id));
      }
      this.memberships.set(state.id, state);
      return Promise.resolve();
    },
    remove: (_market, membership) => {
      const stored = this.memberships.get(membership.state.id);
      if (stored === undefined || stored.version !== membership.persistedVersion) {
        return Promise.reject(new StaleAggregateError('seller-membership', membership.state.id));
      }
      this.memberships.delete(membership.state.id);
      return Promise.resolve();
    },
  };

  readonly roleRepository: RoleRepository = {
    findSystemRole: (market, scope) => {
      const state = [...this.roles.values()].find(
        (r) => r.marketId === market.marketId && r.scope === scope && r.kind === 'system',
      );
      return Promise.resolve(state === undefined ? null : Role.restore(state));
    },
    findById: (market, id) => {
      const state = this.roles.get(id);
      return Promise.resolve(
        state === undefined || state.marketId !== market.marketId ? null : Role.restore(state),
      );
    },
    platformRoles: (market) =>
      Promise.resolve(
        [...this.roles.values()]
          .filter(
            (r) => r.marketId === market.marketId && r.scope === 'platform' && r.sellerId === null,
          )
          .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
          .map((state) => Role.restore(state)),
      ),
    sellerRoles: (market, sellerId) =>
      Promise.resolve(
        [...this.roles.values()]
          .filter(
            (r) =>
              r.marketId === market.marketId &&
              r.scope === 'seller' &&
              (r.sellerId === null || r.sellerId === sellerId),
          )
          .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
          .map((state) => Role.restore(state)),
      ),
    countCustom: (market, scope, sellerId) =>
      Promise.resolve(
        [...this.roles.values()].filter(
          (r) =>
            r.marketId === market.marketId &&
            r.scope === scope &&
            r.kind === 'custom' &&
            r.sellerId === sellerId,
        ).length,
      ),
    nameTaken: (market, scope, sellerId, nameNormalized, exceptRoleId) =>
      Promise.resolve(
        [...this.roles.values()].some(
          (r) =>
            r.marketId === market.marketId &&
            r.scope === scope &&
            r.kind === 'custom' &&
            r.sellerId === sellerId &&
            r.id !== exceptRoleId &&
            Role.restore(r).nameNormalized === nameNormalized,
        ),
      ),
    addCustom: (_market, role) => {
      this.roles.set(role.state.id, role.state);
      return Promise.resolve();
    },
    saveCustom: (_market, edit) => {
      const state = edit.role.state;
      const stored = this.roles.get(state.id);
      if (stored === undefined || stored.version !== edit.role.persistedVersion) {
        return Promise.reject(new StaleAggregateError('role', state.id));
      }
      this.roles.set(state.id, state);
      return Promise.resolve();
    },
    deleteCustom: (_market, role) => {
      const stored = this.roles.get(role.state.id);
      if (stored === undefined || stored.version !== role.persistedVersion) {
        return Promise.reject(new StaleAggregateError('role', role.state.id));
      }
      this.roles.delete(role.state.id);
      return Promise.resolve();
    },
    findBySeedCode: (market, scope, seedCode) => {
      const state = [...this.roles.values()].find(
        (r) => r.marketId === market.marketId && r.scope === scope && r.seedCode === seedCode,
      );
      return Promise.resolve(state === undefined ? null : Role.restore(state));
    },
    addSeeded: (_market, role) => {
      const state = role.state;
      const exists = [...this.roles.values()].some(
        (r) =>
          r.marketId === state.marketId &&
          r.scope === state.scope &&
          (r.seedCode === state.seedCode || (r.kind === 'system' && state.kind === 'system')),
      );
      if (exists) return Promise.resolve(false);
      this.roles.set(state.id, state);
      return Promise.resolve(true);
    },
    applySeed: (_market, upgrade) => {
      const state = upgrade.role.state;
      const stored = this.roles.get(state.id);
      if (stored === undefined || stored.version !== upgrade.role.persistedVersion) {
        return Promise.reject(new StaleAggregateError('role', state.id));
      }
      this.roles.set(state.id, state);
      return Promise.resolve();
    },
  };

  readonly teamAccessRepository: TeamAccessRepository = {
    revisionOf: (market, sellerId) =>
      Promise.resolve(
        Math.max(
          0,
          ...this.teamAccessSteps
            .filter((s) => s.marketId === market.marketId && s.sellerId === sellerId)
            .map((s) => s.revision),
        ),
      ),
    add: (market, step) => {
      const exists = this.teamAccessSteps.some(
        (s) =>
          s.marketId === market.marketId &&
          s.sellerId === step.sellerId &&
          s.revision === step.revision,
      );
      if (!exists) this.teamAccessSteps.push({ ...step, marketId: market.marketId });
      return Promise.resolve(!exists);
    },
  };

  /**
   * The grant read over the fake roles and assignments, as `PrismaRoleGrantReader` answers it:
   * each account's assigned role with its scope, kind, seller and stored keys, and the additions
   * the store of its active membership has reached.
   */
  readonly grantReader: RoleGrantReader = {
    grantsOf: async (market, accountIds) => {
      const grants = new Map<Id<'Account'>, RoleGrant>();
      for (const accountId of accountIds) {
        const assignment = [...this.assignments.values()].find(
          (a) => a.marketId === market.marketId && a.accountId === accountId,
        );
        const role = assignment === undefined ? undefined : this.roles.get(assignment.roleId);
        if (role === undefined || role.marketId !== market.marketId) continue;
        const sellerId = [...this.memberships.values()].find(
          (m) =>
            m.marketId === market.marketId && m.accountId === accountId && m.state === 'active',
        )?.sellerId;
        const reached =
          sellerId === undefined ? 0 : await this.teamAccessRepository.revisionOf(market, sellerId);
        grants.set(accountId, {
          roleId: role.id,
          kind: role.kind,
          scope: role.scope,
          sellerId: role.sellerId,
          storedKeys:
            role.kind === 'system'
              ? []
              : [
                  ...role.permissionKeys,
                  ...(role.additions ?? [])
                    .filter((addition) => addition.revision <= reached)
                    .map((addition) => addition.key),
                ],
        });
      }
      return grants;
    },
  };

  readonly assignmentRepository: RoleAssignmentRepository = {
    heldRoles: (market, roleIds) =>
      Promise.resolve(
        new Set(
          [...this.assignments.values()]
            .filter((a) => a.marketId === market.marketId && roleIds.includes(a.roleId))
            .map((a) => a.roleId),
        ),
      ),
    findByAccount: (market, accountId) => {
      const state = [...this.assignments.values()].find(
        (a) => a.marketId === market.marketId && a.accountId === accountId,
      );
      return Promise.resolve(state === undefined ? null : RoleAssignment.restore(state));
    },
    add: (_market, assignment) => {
      const state = assignment.state;
      if (
        [...this.assignments.values()].some(
          (a) => a.marketId === state.marketId && a.accountId === state.accountId,
        )
      ) {
        return Promise.reject(new Error('role_assignments_market_id_account_id_key'));
      }
      this.assignments.set(state.id, state);
      return Promise.resolve();
    },
    hasActiveHolder: (market, roleId) =>
      Promise.resolve(
        [...this.assignments.values()].some((a) => {
          const account = this.accounts.get(a.accountId);
          return (
            a.marketId === market.marketId &&
            a.roleId === roleId &&
            account?.status === 'active' &&
            account.emailVerifiedAt !== null
          );
        }),
      ),
    activeHoldersOf: (market, roleId) =>
      Promise.resolve(
        [...this.assignments.values()]
          .filter((a) => {
            const account = this.accounts.get(a.accountId);
            return (
              a.marketId === market.marketId &&
              a.roleId === roleId &&
              account?.status === 'active' &&
              account.emailVerifiedAt !== null
            );
          })
          .map((a) => a.accountId),
      ),
    activeHoldersSince: (market, roleId) =>
      Promise.resolve(
        [...this.assignments.values()]
          .filter((a) => {
            const account = this.accounts.get(a.accountId);
            return (
              a.marketId === market.marketId &&
              a.roleId === roleId &&
              account?.status === 'active' &&
              account.emailVerifiedAt !== null
            );
          })
          .map((a) => ({ accountId: a.accountId, since: a.assignedAt })),
      ),
    activePlatformHolderSince: () => Promise.resolve(null),
    countActiveHolders: (market, roleId, limit) =>
      Promise.resolve(
        Math.min(
          limit,
          [...this.assignments.values()].filter((a) => {
            const account = this.accounts.get(a.accountId);
            return (
              a.marketId === market.marketId &&
              a.roleId === roleId &&
              account?.status === 'active' &&
              account.emailVerifiedAt !== null
            );
          }).length,
        ),
      ),
    activeHoldersOfInSeller: (market, roleId, sellerId) =>
      Promise.resolve(
        [...this.assignments.values()]
          .filter((a) => {
            const account = this.accounts.get(a.accountId);
            return (
              a.marketId === market.marketId &&
              a.roleId === roleId &&
              account?.status === 'active' &&
              account.emailVerifiedAt !== null &&
              [...this.memberships.values()].some(
                (m) =>
                  m.marketId === market.marketId &&
                  m.accountId === a.accountId &&
                  m.sellerId === sellerId &&
                  m.state === 'active',
              )
            );
          })
          .map((a) => a.accountId),
      ),
    save: (_market, assignment) => {
      const state = assignment.state;
      if (state.version === assignment.persistedVersion) return Promise.resolve();
      if (this.assignments.get(state.id)?.version !== assignment.persistedVersion) {
        return Promise.reject(new StaleAggregateError('role-assignment', state.id));
      }
      this.assignments.set(state.id, state);
      return Promise.resolve();
    },
    remove: (_market, assignment) => {
      const stored = this.assignments.get(assignment.state.id);
      if (stored === undefined || stored.version !== assignment.persistedVersion) {
        return Promise.reject(new StaleAggregateError('role-assignment', assignment.state.id));
      }
      this.assignments.delete(assignment.state.id);
      return Promise.resolve();
    },
  };

  /** The marks of customers' addresses (marketing 3.2), as `identity.email_marks` holds them. */
  readonly emailMarkRows: {
    readonly marketId: string;
    accountId: string | null;
    expiresAt: Temporal.Instant | null;
    readonly mark: EmailMark;
  }[] = [];

  readonly emailMarkRepository: EmailMarkRepository = (() => {
    const same = (a: EmailMark, b: EmailMark) =>
      a.keyVersion === b.keyVersion && Buffer.from(a.hmac).equals(Buffer.from(b.hmac));
    const erased = (market: MarketContext, now: Temporal.Instant) =>
      this.emailMarkRows.filter(
        (row) =>
          row.marketId === market.marketId &&
          row.expiresAt !== null &&
          Temporal.Instant.compare(row.expiresAt, now) > 0,
      );
    const of = (market: MarketContext, accountId: string) =>
      this.emailMarkRows.filter(
        (row) => row.marketId === market.marketId && row.accountId === accountId,
      );
    return {
      keep: (market, accountId, mark) => {
        this.emailMarkRows.push({ marketId: market.marketId, accountId, expiresAt: null, mark });
        return Promise.resolve();
      },
      ofAccount: (market, accountId) =>
        Promise.resolve(of(market, accountId).map((row) => row.mark)),
      cutFrom: (market, accountId, versions, expiresAt) => {
        for (const row of of(market, accountId)) {
          if (versions.includes(row.mark.keyVersion)) {
            Object.assign(row, { accountId: null, expiresAt });
          } else {
            this.emailMarkRows.splice(this.emailMarkRows.indexOf(row), 1);
          }
        }
        return Promise.resolve();
      },
      anyErased: (market, marks, now) =>
        Promise.resolve(
          erased(market, now).some((row) => marks.some((mark) => same(mark, row.mark))),
        ),
      anyErasedUnder: (market, versions, now) =>
        Promise.resolve(erased(market, now).some((row) => versions.includes(row.mark.keyVersion))),
      purgeExpired: (market, now) => {
        const kept = this.emailMarkRows.filter(
          (row) =>
            row.marketId !== market.marketId ||
            row.expiresAt === null ||
            Temporal.Instant.compare(row.expiresAt, now) > 0,
        );
        const count = this.emailMarkRows.length - kept.length;
        this.emailMarkRows.splice(0, this.emailMarkRows.length, ...kept);
        return Promise.resolve(count);
      },
    };
  })();

  /** Under another key ring than the usual one (version 1): a rotation, or no key at all. */
  emailMarksWith(keys: Readonly<Record<number, string>>, current: number | null): EmailMarks {
    return new EmailMarks(new HmacEmailMarkKeys(keys, current), this.emailMarkRepository);
  }

  /** How long records are kept, as the law rules say (ADR-0076). */
  readonly retention = new FakeRetentionPeriods();

  readonly emailMarks = this.emailMarksWith({ 1: 'email-mark-test-key-0123456789abcdef' }, 1);

  /** The notices of confirmed changes, by `${accountId}|${accountVersion}` (sealed in the real store). */
  readonly emailChangeNotices = new Map<string, EmailChangeNotice>();

  readonly emailChangeStore: EmailChangeStore = {
    recordNotice: (_market, accountId, accountVersion, notice) => {
      const key = `${accountId}|${accountVersion}`;
      if (this.emailChangeNotices.has(key)) {
        return Promise.reject(new Error('email_change_notices_pkey'));
      }
      this.emailChangeNotices.set(key, { ...notice });
      return Promise.resolve();
    },
    noticeOf: (_market, accountId, accountVersion) => {
      const notice = this.emailChangeNotices.get(`${accountId}|${accountVersion}`);
      if (notice === undefined) return Promise.resolve('missing' as const);
      return Promise.resolve(
        this.subjectKeys.get(accountId) === 'destroyed' ? ('unreadable' as const) : notice,
      );
    },
    forgetNotice: (_market, accountId, accountVersion) =>
      Promise.resolve(this.emailChangeNotices.delete(`${accountId}|${accountVersion}`)),
    clearLapsedPendingEmails: (market, before) => {
      let count = 0;
      for (const [id, state] of this.accounts) {
        const at = state.pendingEmailRequestedAt ?? null;
        if (state.marketId !== market.marketId || at === null) continue;
        if (Temporal.Instant.compare(at, before) > 0) continue;
        this.accounts.set(id, {
          ...state,
          pendingEmail: null,
          pendingEmailRequestedAt: null,
          version: state.version + 1,
        });
        count += 1;
      }
      return Promise.resolve(count);
    },
  };

  readonly linkRepository: OneTimeLinkRepository = {
    findById: (market, id) => {
      const state = this.links.get(id);
      return Promise.resolve(
        state === undefined || state.marketId !== market.marketId
          ? null
          : OneTimeLink.restore(state),
      );
    },
    findFor: (market, accountId, purpose) => {
      const state = [...this.links.values()].find(
        (l) => l.marketId === market.marketId && l.accountId === accountId && l.purpose === purpose,
      );
      return Promise.resolve(state === undefined ? null : OneTimeLink.restore(state));
    },
    findByTokenHash: (market, tokenHash) => {
      const state = [...this.links.values()].find(
        (l) =>
          l.marketId === market.marketId &&
          l.tokenHash !== null &&
          hex(l.tokenHash) === hex(tokenHash),
      );
      return Promise.resolve(state === undefined ? null : OneTimeLink.restore(state));
    },
    add: (_market, link) => {
      this.links.set(link.state.id, link.state);
      return Promise.resolve();
    },
    save: (_market, link) => {
      const stored = this.links.get(link.state.id);
      if (stored === undefined || stored.version !== link.persistedVersion) {
        return Promise.reject(new StaleAggregateError('one-time-link', link.state.id));
      }
      this.links.set(link.state.id, link.state);
      return Promise.resolve();
    },
    consume: (market, id, expectedVersion, now) => {
      const stored = this.links.get(id);
      if (
        stored === undefined ||
        stored.marketId !== market.marketId ||
        stored.version !== expectedVersion ||
        stored.consumedAt !== null ||
        stored.expiresAt === null ||
        Temporal.Instant.compare(stored.expiresAt, now) <= 0
      ) {
        return Promise.resolve(false);
      }
      this.links.set(id, { ...stored, consumedAt: now, version: stored.version + 1 });
      return Promise.resolve(true);
    },
    cancelUnused: (market, accountId, purpose) => {
      const state = [...this.links.values()].find(
        (l) =>
          l.marketId === market.marketId &&
          l.accountId === accountId &&
          l.purpose === purpose &&
          l.consumedAt === null,
      );
      if (state === undefined) return Promise.resolve(false);
      this.links.set(state.id, {
        ...state,
        tokenHash: null,
        issuedAt: null,
        expiresAt: null,
        version: state.version + 1,
      });
      return Promise.resolve(true);
    },
    purgeSpent: () => Promise.resolve(0),
  };

  readonly mailTransport: MailTransport = {
    send: (message) => {
      if (this.mailDown) return Promise.reject(new Error('mail transport down'));
      this.mails.push(message);
      return Promise.resolve();
    },
  };

  readonly stepUpRepository: StepUpRepository = {
    policiesOf: (market, sellerId) => {
      const prefix = `${market.marketId}|${sellerId}|`;
      return Promise.resolve(
        [...this.stepUpPolicies]
          .filter(([key]) => key.startsWith(prefix))
          .map(([key, row]) => ({
            actionKey: key.slice(prefix.length),
            required: row.required,
            updatedAt: row.updatedAt,
          })),
      );
    },
    policyOf: (market, sellerId, actionKey) =>
      Promise.resolve(
        this.stepUpPolicies.get(`${market.marketId}|${sellerId}|${actionKey}`)?.required ?? null,
      ),
    savePolicy: (market, sellerId, actionKey, required, _updatedBy, now) => {
      this.stepUpPolicies.set(`${market.marketId}|${sellerId}|${actionKey}`, {
        required,
        updatedAt: now,
      });
      return Promise.resolve();
    },
    proofOf: (market, sessionId, actionKey) =>
      Promise.resolve(
        this.stepUpSubjects.has(`${market.marketId}|${sessionId}|${actionKey}`)
          ? null
          : (this.stepUpProofs.get(`${market.marketId}|${sessionId}|${actionKey}`) ?? null),
      ),
    takeProof: (market, sessionId, actionKey, subject) => {
      const key = `${market.marketId}|${sessionId}|${actionKey}`;
      if (this.stepUpSubjects.get(key) !== subject) return Promise.resolve(null);
      this.stepUpSubjects.delete(key);
      const verifiedAt = this.stepUpProofs.get(key) ?? null;
      this.stepUpProofs.delete(key);
      return Promise.resolve(verifiedAt);
    },
    recordProof: (market, sessionId, actionKey, now, subject) => {
      const key = `${market.marketId}|${sessionId}|${actionKey}`;
      this.stepUpProofs.set(key, now);
      if (subject === undefined) this.stepUpSubjects.delete(key);
      else this.stepUpSubjects.set(key, subject);
      return Promise.resolve();
    },
  };

  private agentAccessStateOf(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): AgentAccessStateCode | null {
    const row = this.agentAccess.get(accountId);
    return row === undefined || row.marketId !== market.marketId ? null : row.state;
  }

  readonly agentAccessReader: AgentAccessReader = {
    stateOf: (market: MarketContext, accountId: Id<'Account'>) =>
      Promise.resolve(this.agentAccessStateOf(market, accountId)),
  };

  /** As the Prisma writer: the stored account must be an active agent account, or nothing is written. */
  readonly agentAccessWriter: AgentAccessWriter = {
    grant: (market: MarketContext, accountId: Id<'Account'>) => {
      const account = this.accounts.get(accountId);
      if (
        account?.marketId !== market.marketId ||
        account.population !== 'agent' ||
        account.status !== 'active'
      ) {
        return Promise.reject(new AgentAccessPopulationError());
      }
      this.agentAccess.set(accountId, { marketId: market.marketId, state: 'active' });
      return Promise.resolve();
    },
  };

  /** The openings of a seller's panel by an admin (SEL-08). */
  readonly acting = new InMemoryActingSessions({
    account: (market, id) => {
      const account = this.accounts.get(id);
      return account?.marketId === market.marketId ? account : null;
    },
    sessionsInvalidatedAt: (id) => this.sessionsInvalidatedAt.get(id) ?? null,
    session: (id) => this.sessions.get(id)?.session ?? null,
    activeSellerOf: (market, id) =>
      [...this.memberships.values()].find(
        (m) => m.marketId === market.marketId && m.accountId === id && m.state === 'active',
      )?.sellerId ?? null,
    sellerAccess: (market, id) => {
      const access = this.sellerAccess.get(id);
      return access?.marketId === market.marketId ? access.state : null;
    },
  });

  readonly sessionRepository: SessionRepository = {
    add: (_market: MarketContext, session: Session, tokenHash: Uint8Array) => {
      this.sessions.set(session.id, { session, tokenHash: hex(tokenHash) });
      return Promise.resolve();
    },
    findForAuthentication: (market: MarketContext, tokenHash: Uint8Array) => {
      const found = [...this.sessions.values()].find(
        (s) => s.session.marketId === market.marketId && s.tokenHash === hex(tokenHash),
      );
      if (found === undefined) return Promise.resolve(null);
      const account = this.accounts.get(found.session.accountId)!;
      const membership = [...this.memberships.values()].find(
        (m) =>
          m.marketId === market.marketId &&
          m.accountId === found.session.accountId &&
          m.state === 'active',
      );
      const sellerId = found.session.sellerId;
      const access = sellerId === null ? undefined : this.sellerAccess.get(sellerId);
      const answer: SessionForAuthentication = {
        session: found.session,
        accountStatus: account.status,
        activeMembershipSellerId: membership?.sellerId ?? null,
        sellerAccessState:
          access === undefined || access.marketId !== market.marketId ? null : access.state,
        agentAccessState: this.agentAccessStateOf(market, found.session.accountId),
      };
      return Promise.resolve(answer);
    },
    findById: (market: MarketContext, id: Id<'Session'>) => {
      const found = this.sessions.get(id);
      return Promise.resolve(
        found === undefined || found.session.marketId !== market.marketId ? null : found.session,
      );
    },
    listUnrevokedOf: (market, accountId, now, limit) =>
      Promise.resolve(
        [...this.sessions.values()]
          .map((found) => found.session)
          .filter(
            (s) =>
              s.marketId === market.marketId &&
              s.accountId === accountId &&
              s.revokedAt === null &&
              Temporal.Instant.compare(s.absoluteExpiresAt, now) > 0,
          )
          .sort((a, b) => Temporal.Instant.compare(b.lastSeenAt, a.lastSeenAt))
          .slice(0, limit),
      ),
    touch: (_market, id, now, lastSeenBefore) => {
      const found = this.sessions.get(id);
      if (
        found !== undefined &&
        found.session.revokedAt === null &&
        Temporal.Instant.compare(found.session.lastSeenAt, lastSeenBefore) <= 0
      ) {
        found.session = { ...found.session, lastSeenAt: now };
      }
      return Promise.resolve();
    },
    revoke: async (context, id, accountId, reason, now) => {
      const { market } = context;
      const found = this.sessions.get(id);
      const revoked =
        found !== undefined &&
        found.session.marketId === market.marketId &&
        found.session.accountId === accountId &&
        found.session.revokedAt === null;
      if (revoked) {
        found.session = { ...found.session, revokedAt: now, revokedReason: reason };
      }
      // As the real one: an opening ends also when the session was already revoked.
      await endActingSessions(this, context, { adminSessionId: id }, 'admin-session-ended', now);
      return revoked;
    },
    revokeAllOf: async (context, accountId, reason, now, exceptId) => {
      const { market } = context;
      let count = 0;
      for (const found of this.sessions.values()) {
        const s = found.session;
        if (
          s.marketId === market.marketId &&
          s.accountId === accountId &&
          s.revokedAt === null &&
          s.id !== exceptId
        ) {
          found.session = { ...s, revokedAt: now, revokedReason: reason };
          count += 1;
        }
      }
      const stamped = this.sessionsInvalidatedAt.get(accountId);
      if (stamped === undefined || Temporal.Instant.compare(stamped, now) < 0) {
        this.sessionsInvalidatedAt.set(accountId, now);
      }
      const ends = [
        [{ adminAccountId: accountId }, 'admin-session-ended'],
        [{ ownerAccountId: accountId }, 'owner-sessions-ended'],
      ] as const;
      for (const [who, why] of ends) await endActingSessions(this, context, who, why, now);
      return count;
    },
    sessionsInvalidatedAt: (_market, accountId) =>
      Promise.resolve(this.sessionsInvalidatedAt.get(accountId) ?? null),
    revokeAllOfSeller: async (context, sellerId, reason, now) => {
      const { market } = context;
      let count = 0;
      for (const found of this.sessions.values()) {
        const s = found.session;
        if (s.marketId === market.marketId && s.sellerId === sellerId && s.revokedAt === null) {
          found.session = { ...s, revokedAt: now, revokedReason: reason };
          count += 1;
        }
      }
      await endActingSessions(this, context, { sellerId }, 'seller-access-changed', now);
      return count;
    },
    rotate: (market, id, accountId, tokenHash) => {
      const found = this.sessions.get(id);
      if (
        found === undefined ||
        found.session.marketId !== market.marketId ||
        found.session.accountId !== accountId ||
        found.session.revokedAt !== null
      ) {
        return Promise.resolve(false);
      }
      found.tokenHash = hex(tokenHash);
      return Promise.resolve(true);
    },
    purgeExpired: () => Promise.resolve(0),
  };

  readonly throttleRepository: ThrottleRepository = {
    reserve: (market: MarketContext, counters: readonly ThrottleCounter[], now) => {
      if (this.throttlesDown) return Promise.reject(new Error('counter table unreachable'));
      return Promise.resolve(
        counters.map((counter) => {
          const key = `${market.marketId}|${counter.kind}|${hex(counter.keyHash)}`;
          const existing = this.throttles.get(key);
          const created: ThrottleReservation & { accountKey: string | null } = {
            kind: counter.kind,
            keyHash: counter.keyHash,
            accountKey: counter.accountKey === null ? null : hex(counter.accountKey),
            attempts: 0,
            windowStartedAt: now,
            blockedUntil: null,
          };
          let row = existing ?? created;
          if (
            existing !== undefined &&
            Temporal.Instant.compare(row.windowStartedAt, windowRestartBefore(counter.rule, now)) <=
              0
          ) {
            row = { ...row, attempts: 0, windowStartedAt: now };
          }
          row = { ...row, attempts: row.attempts + 1 };
          this.throttles.set(key, row);
          const reservation: ThrottleReservation = {
            kind: row.kind,
            keyHash: row.keyHash,
            attempts: row.attempts,
            windowStartedAt: row.windowStartedAt,
            blockedUntil: row.blockedUntil,
          };
          return reservation;
        }),
      );
    },
    release: (market, reservations) => {
      for (const r of reservations) {
        const key = `${market.marketId}|${r.kind}|${hex(r.keyHash)}`;
        const row = this.throttles.get(key);
        if (
          row !== undefined &&
          row.attempts > 0 &&
          row.windowStartedAt.equals(r.windowStartedAt)
        ) {
          this.throttles.set(key, { ...row, attempts: row.attempts - 1 });
        }
      }
      return Promise.resolve();
    },
    block: (market, blocks) => {
      for (const { reservation: r, until } of blocks) {
        const key = `${market.marketId}|${r.kind}|${hex(r.keyHash)}`;
        const row = this.throttles.get(key);
        if (row !== undefined && row.windowStartedAt.equals(r.windowStartedAt)) {
          this.throttles.set(key, { ...row, blockedUntil: until });
        }
      }
      return Promise.resolve();
    },
    clearAccount: (market, accountKey) => {
      let count = 0;
      for (const [key, row] of this.throttles) {
        if (
          key.startsWith(`${market.marketId}|`) &&
          row.accountKey === hex(accountKey) &&
          (row.kind === 'sign-in.account' || row.kind === 'sign-in.account-origin')
        ) {
          this.throttles.delete(key);
          count += 1;
        }
      }
      return Promise.resolve(count);
    },
    purge: () => Promise.resolve(0),
  };

  readonly signUpSourceRepository: SignUpSourceRepository = {
    put: (market, accountId, source, day) => {
      const key = `${market.marketId}|${accountId}`;
      if (source === null) this.signUpSources.delete(key);
      else this.signUpSources.set(key, { ...source, day: day.toString() });
      return Promise.resolve();
    },
    days: (market, after, until, limit) =>
      Promise.resolve(
        [...new Set(this.#sourcesOf(market).map(([, row]) => row.day))]
          .filter((day) => day > after.toString() && day <= until.toString())
          .sort()
          .slice(0, limit)
          .map((day) => Temporal.PlainDate.from(day)),
      ),
    confirmedOf: (market, day, after, limit) =>
      Promise.resolve(
        this.#sourcesOf(market)
          .map(([key, row]) => ({ accountId: key.split('|')[1] as Id<'Account'>, row }))
          .filter(
            ({ accountId, row }) =>
              row.day === day.toString() &&
              (after === null || accountId > after) &&
              this.accounts.get(accountId)?.emailVerifiedAt != null,
          )
          .sort((a, b) => (a.accountId < b.accountId ? -1 : 1))
          .slice(0, limit)
          .map(({ accountId, row: { source, arm } }) => ({ accountId, source, arm })),
      ),
    deleteDay: (market, day) =>
      Promise.resolve(this.#dropSources(market, (kept) => kept === day.toString())),
    purgeUntil: (market, until) =>
      Promise.resolve(this.#dropSources(market, (kept) => kept <= until.toString())),
  };

  #sourcesOf(market: MarketContext) {
    return [...this.signUpSources].filter(([key]) => key.startsWith(`${market.marketId}|`));
  }

  #dropSources(market: MarketContext, drop: (day: string) => boolean): number {
    const gone = this.#sourcesOf(market).filter(([, row]) => drop(row.day));
    for (const [key] of gone) this.signUpSources.delete(key);
    return gone.length;
  }

  readonly externalIdentityRepository: ExternalIdentityRepository = {
    findBySubject: (market, provider, subject) =>
      Promise.resolve(
        this.externalIdentities.get(`${market.marketId}|${provider}|${subject}`) ?? null,
      ),
    findForAccount: (market, accountId, provider) =>
      Promise.resolve(
        [...this.externalIdentities.values()].find(
          (row) =>
            row.marketId === market.marketId &&
            row.accountId === accountId &&
            row.provider === provider,
        ) ?? null,
      ),
    add: (market, identity) => {
      const key = `${market.marketId}|${identity.provider}|${identity.subject}`;
      const taken =
        this.externalIdentities.has(key) ||
        [...this.externalIdentities.values()].some(
          (row) =>
            row.marketId === market.marketId &&
            row.accountId === identity.accountId &&
            row.provider === identity.provider,
        );
      if (taken) return Promise.resolve(err({ code: 'identity.taken' as const }));
      this.externalIdentities.set(key, { ...identity, marketId: market.marketId });
      return Promise.resolve(ok(undefined));
    },
  };

  readonly oneTapTokenRepository: OneTapTokenRepository = {
    useNonce: (market, _provider, nonceHash, keptUntil) => {
      const key = `${market.marketId}|${hex(nonceHash)}`;
      if (this.oneTapNonces.has(key)) return Promise.resolve(false);
      this.oneTapNonces.set(key, keptUntil);
      return Promise.resolve(true);
    },
    addTicket: (market, ticketHash, ticket) => {
      this.oneTapTickets.set(`${market.marketId}|${hex(ticketHash)}`, ticket);
      return Promise.resolve();
    },
    findTicket: (market, ticketHash, now) => {
      const ticket = this.oneTapTickets.get(`${market.marketId}|${hex(ticketHash)}`);
      const live = ticket !== undefined && Temporal.Instant.compare(ticket.expiresAt, now) > 0;
      return Promise.resolve(live ? ticket : null);
    },
    dropTicket: (market, ticketHash) =>
      Promise.resolve(this.oneTapTickets.delete(`${market.marketId}|${hex(ticketHash)}`)),
    purgeExpired: () => Promise.resolve(0),
  };

  /** The admin's switches; `bind` is what settings' binding module calls at start. */
  readonly signInSwitches: SignInMethodSwitches & SignInSwitchesBinding = {
    switchedOn: () => Promise.resolve(this.provider.switchedOn ? [this.provider.name] : []),
    bind: () => undefined,
  };

  readonly signInProviders: SignInProviders = {
    configured: () => (this.provider.configured ? [this.provider.name] : []),
    authorizationUrl: (_market, _provider, flow) =>
      this.provider.configured
        ? `https://provider.test/auth?state=${flow.state}&nonce=${flow.nonce}&code_challenge=${flow.codeChallenge}`
        : null,
    exchange: (_market, _provider, code, flow) => {
      this.provider.exchanges.push({ code, codeVerifier: flow.codeVerifier, nonce: flow.nonce });
      this.provider.onExchange?.();
      return Promise.resolve(
        this.provider.failure === null ? ok(this.provider.identity) : err(this.provider.failure),
      );
    },
    oneTapClientId: (_market, provider) =>
      this.provider.configured && provider === 'google'
        ? 'client-123.apps.googleusercontent.com'
        : null,
    verifyCredential: (_market, _provider, credential, nonce) => {
      this.provider.credentials.push({ credential, nonce });
      const { subject, email } = this.provider.identity;
      if (this.provider.failure !== null) return Promise.resolve(err(this.provider.failure));
      // The real adapter reads the nonce from the signed token; here the credential ends with it.
      if (email === null || !credential.endsWith(`.${nonce}`)) {
        return Promise.resolve(err('provider.rejected' as const));
      }
      const deadFrom = Temporal.Now.instant().add({ minutes: 11 });
      return Promise.resolve(ok({ subject, email, deadFrom }));
    },
  };

  readonly recordRepository: SignInRecordRepository = {
    add: (market, record) => {
      this.records.push({ ...record, marketId: market.marketId });
      return Promise.resolve();
    },
    latestSuccessBefore: (market, accountId, exceptSession) => {
      const latest = this.records
        .filter(
          (record) =>
            record.marketId === market.marketId &&
            record.accountId === accountId &&
            record.outcome === 'signed-in' &&
            (exceptSession === null || record.sessionId !== exceptSession),
        )
        .reduce<Temporal.Instant | null>(
          (best, record) =>
            best === null || Temporal.Instant.compare(record.occurredAt, best) > 0
              ? record.occurredAt
              : best,
          null,
        );
      return Promise.resolve(latest);
    },
    pageOfCustomer: (market, query, direction, window) => {
      const sign = direction === 'asc' ? 1 : -1;
      const rows = this.customerRecords(market.marketId, query)
        .sort(
          (a, b) =>
            sign *
            (Temporal.Instant.compare(a.occurredAt, b.occurredAt) || a.id.localeCompare(b.id)),
        )
        .slice(window.offset, window.offset + window.limit)
        .map(({ id, occurredAt, outcome, device }) => ({ id, occurredAt, outcome, device }));
      return Promise.resolve(rows);
    },
    countOfCustomer: (market, query) =>
      Promise.resolve(this.customerRecords(market.marketId, query).length),
    customerAddressOf: (market, accountId, recordId, since) => {
      const found = this.records.find(
        (record) =>
          record.marketId === market.marketId &&
          record.id === recordId &&
          record.accountId === accountId &&
          record.population === 'customer' &&
          Temporal.Instant.compare(record.occurredAt, since) >= 0,
      );
      return Promise.resolve(
        found === undefined ? null : { address: found.address, occurredAt: found.occurredAt },
      );
    },
    oldest: () => Promise.resolve(null),
    deleteBetween: () => Promise.resolve(0),
  };

  /** One customer's records as `pageOfCustomer` filters them (any order). */
  private customerRecords(
    marketId: string,
    query: CustomerSignInQuery,
  ): (SignInRecord & { marketId: string })[] {
    return this.records.filter(
      (record) =>
        record.marketId === marketId &&
        record.accountId === query.accountId &&
        record.population === 'customer' &&
        !(CREDIT_CONFIRMATION_OUTCOMES as readonly string[]).includes(record.outcome) &&
        Temporal.Instant.compare(record.occurredAt, query.from) >= 0 &&
        (query.to === null || Temporal.Instant.compare(record.occurredAt, query.to) < 0) &&
        (query.results === null || query.results.includes(customerSignInResultOf(record.outcome))),
    );
  }

  readonly factorRepository: SecondFactorRepository = {
    findByAccount: (market, accountId) => {
      const state = this.factors.get(accountId);
      return Promise.resolve(
        state === undefined || state.marketId !== market.marketId
          ? null
          : SecondFactor.restore(state),
      );
    },
    add: (_market, factor) => {
      const state = factor.state;
      if (this.factors.has(state.accountId)) {
        return Promise.reject(new StaleAggregateError('second-factor', state.id));
      }
      this.factors.set(state.accountId, state);
      return Promise.resolve();
    },
    save: (_market, factor) => {
      const state = factor.state;
      if (state.version === factor.persistedVersion) return Promise.resolve();
      const stored = this.factors.get(state.accountId);
      if (stored?.id !== state.id || stored.version !== factor.persistedVersion) {
        return Promise.reject(new StaleAggregateError('second-factor', state.id));
      }
      this.factors.set(state.accountId, state);
      return Promise.resolve();
    },
    acceptStep: (market, id, step) => {
      const stored = [...this.factors.values()].find(
        (state) => state.id === id && state.marketId === market.marketId,
      );
      if (
        stored?.state !== 'active' ||
        (stored.lastAcceptedStep !== null && stored.lastAcceptedStep >= step)
      ) {
        return Promise.resolve(false);
      }
      this.factors.set(stored.accountId, {
        ...stored,
        lastAcceptedStep: step,
        version: stored.version + 1,
      });
      return Promise.resolve(true);
    },
    useRecoveryCode: (market, id, codeHash, now) => {
      const stored = [...this.factors.values()].find(
        (state) => state.id === id && state.marketId === market.marketId,
      );
      const wanted = hex(codeHash);
      const code = stored?.recoveryCodes.find(
        (candidate) => candidate.usedAt === null && hex(candidate.codeHash) === wanted,
      );
      if (stored?.state !== 'active' || code === undefined) return Promise.resolve(false);
      this.factors.set(stored.accountId, {
        ...stored,
        recoveryCodes: stored.recoveryCodes.map((candidate) =>
          candidate.position === code.position ? { ...candidate, usedAt: now } : candidate,
        ),
        version: stored.version + 1,
      });
      return Promise.resolve(true);
    },
    removeOf: (market, accountId) => {
      const stored = this.factors.get(accountId);
      if (stored === undefined || stored.marketId !== market.marketId) {
        return Promise.resolve(false);
      }
      this.factors.delete(accountId);
      return Promise.resolve(true);
    },
    presentAmong: (market, accountIds) =>
      Promise.resolve(
        new Set(
          accountIds.filter(
            (accountId) => this.factors.get(accountId)?.marketId === market.marketId,
          ),
        ),
      ),
    activeAmong: (market, accountIds) =>
      Promise.resolve(
        new Set(
          accountIds.filter((accountId) => {
            const stored = this.factors.get(accountId);
            return stored?.state === 'active' && stored.marketId === market.marketId;
          }),
        ),
      ),
  };

  readonly challengeRepository: SignInChallengeRepository = {
    add: (_market, challenge, tokenHash) => {
      this.challenges.set(challenge.id, { challenge, tokenHash: hex(tokenHash) });
      return Promise.resolve();
    },
    findByTokenHash: (market, tokenHash) => {
      const wanted = hex(tokenHash);
      const found = [...this.challenges.values()].find(
        (entry) => entry.tokenHash === wanted && entry.challenge.marketId === market.marketId,
      );
      return Promise.resolve(found?.challenge ?? null);
    },
    reserveAttempt: (market, id, maxAttempts, now) => {
      const entry = this.challenges.get(id);
      const challenge = entry?.challenge;
      if (
        entry === undefined ||
        challenge === undefined ||
        challenge.marketId !== market.marketId ||
        challenge.consumedAt !== null ||
        challenge.attempts >= maxAttempts ||
        Temporal.Instant.compare(challenge.expiresAt, now) <= 0
      ) {
        return Promise.resolve(false);
      }
      entry.challenge = { ...challenge, attempts: challenge.attempts + 1 };
      return Promise.resolve(true);
    },
    consume: (market, id, now) => {
      const entry = this.challenges.get(id);
      const challenge = entry?.challenge;
      if (
        entry === undefined ||
        challenge === undefined ||
        challenge.marketId !== market.marketId ||
        challenge.consumedAt !== null ||
        Temporal.Instant.compare(challenge.expiresAt, now) <= 0
      ) {
        return Promise.resolve(false);
      }
      entry.challenge = { ...challenge, consumedAt: now };
      return Promise.resolve(true);
    },
    voidAllOf: (market, accountId) => {
      let count = 0;
      for (const [id, entry] of this.challenges) {
        if (
          entry.challenge.accountId === accountId &&
          entry.challenge.marketId === market.marketId
        ) {
          this.challenges.delete(id);
          count += 1;
        }
      }
      return Promise.resolve(count);
    },
    purgeExpired: () => Promise.resolve(0),
  };

  /** The request with this id in this Market, or undefined. */
  private emailCodeEntry(marketId: string, id: string) {
    return [...this.emailCodes.values()].find(
      (entry) => entry.code.id === id && entry.code.marketId === marketId,
    );
  }

  private creditCodeEntry(marketId: string, id: string) {
    const entry = this.creditCodes.get(id);
    return entry !== undefined && entry.code.marketId === marketId ? entry : undefined;
  }

  readonly creditConfirmationRepository: CreditConfirmationRepository = {
    signInStateOf: (market, accountId) => {
      const state = this.accounts.get(accountId);
      return Promise.resolve(
        state === undefined || state.marketId !== market.marketId || state.population !== 'customer'
          ? null
          : {
              active: state.status === 'active',
              emailVerified: state.emailVerifiedAt !== null,
              signInChangedAt: this.signInChanges.get(accountId) ?? null,
            },
      );
    },
    recordSignInChange: (market, accountId, now) => {
      this.signInChanges.set(accountId, now);
      for (const [id, { session }] of this.sessions) {
        if (session.accountId === accountId) {
          this.stepUpProofs.delete(`${market.marketId}|${id}|${CREDIT_SPEND_ACTION}`);
        }
      }
      for (const [id, { code }] of this.creditCodes) {
        if (code.accountId === accountId) this.creditCodes.delete(id);
      }
      return Promise.resolve();
    },
    findBySession: (market, sessionId) =>
      Promise.resolve(
        [...this.creditCodes.values()].find(
          ({ code }) => code.sessionId === sessionId && code.marketId === market.marketId,
        )?.code ?? null,
      ),
    findById: (market, id) =>
      Promise.resolve(this.creditCodeEntry(market.marketId, id)?.code ?? null),
    replace: (_market, code) => {
      for (const [id, entry] of this.creditCodes) {
        if (entry.code.sessionId === code.sessionId) this.creditCodes.delete(id);
      }
      this.creditCodes.set(code.id, { code, codeHash: null });
      return Promise.resolve();
    },
    storeCode: (market, id, codeHash, now) => {
      const entry = this.creditCodeEntry(market.marketId, id);
      if (
        entry === undefined ||
        entry.codeHash !== null ||
        Temporal.Instant.compare(entry.code.expiresAt, now) <= 0
      ) {
        return Promise.resolve(false);
      }
      entry.codeHash = hex(codeHash);
      entry.code = { ...entry.code, mailed: true };
      return Promise.resolve(true);
    },
    reserveAttempt: (market, id, maxAttempts, now) => {
      const entry = this.creditCodeEntry(market.marketId, id);
      if (
        entry === undefined ||
        entry.codeHash === null ||
        entry.code.attempts >= maxAttempts ||
        Temporal.Instant.compare(entry.code.expiresAt, now) <= 0
      ) {
        return Promise.resolve(false);
      }
      entry.code = { ...entry.code, attempts: entry.code.attempts + 1 };
      return Promise.resolve(true);
    },
    codeMatches: (market, id, codeHash) => {
      const entry = this.creditCodeEntry(market.marketId, id);
      return Promise.resolve(entry?.codeHash != null && entry.codeHash === hex(codeHash));
    },
    remove: (_market, id) => Promise.resolve(this.creditCodes.delete(id)),
    purgeExpired: () => Promise.resolve(0),
  };

  private sellerSignUpEntry(marketId: string, id: string) {
    return [...this.sellerSignUps.values()].find(
      (entry) => entry.request.id === id && entry.request.marketId === marketId,
    );
  }

  /** As the guarded statements: `when` decides, `change` applies; true when it did. */
  private changeSignUp(
    entry: ReturnType<IdentityFakes['sellerSignUpEntry']>,
    when: (found: NonNullable<typeof entry>) => boolean,
    change: Partial<SellerSignUpRequest>,
  ): Promise<boolean> {
    if (entry === undefined || !when(entry)) return Promise.resolve(false);
    entry.request = { ...entry.request, ...change };
    return Promise.resolve(true);
  }

  private changeJourney(
    marketId: string,
    requestId: string,
    change: (journey: SellerSignUpProgress) => Partial<SellerSignUpProgress>,
  ): Promise<void> {
    const journey = this.sellerSignUpJourneys.get(requestId);
    if (journey?.marketId === marketId) {
      this.sellerSignUpJourneys.set(requestId, { ...journey, ...change(journey) });
    }
    return Promise.resolve();
  }

  readonly sellerSignUpJourneyRepository: SellerSignUpJourneyRepository = {
    asked: ({ marketId }, { id, requestId, replaces, at }) => {
      const open = replaces === null ? undefined : this.sellerSignUpJourneys.get(replaces);
      if (open?.marketId === marketId && open.sellerId === null && !open.hadAccount) {
        this.sellerSignUpJourneys.delete(replaces!);
        this.sellerSignUpJourneys.set(requestId, open);
      } else {
        this.sellerSignUpJourneys.set(requestId, {
          marketId,
          signUpId: id,
          startedAt: at,
          emailProvenAt: null,
          sellerId: null,
          hadAccount: false,
        });
      }
      return Promise.resolve();
    },
    emailProven: ({ marketId }, requestId, at) =>
      this.changeJourney(marketId, requestId, ({ emailProvenAt }) => ({
        emailProvenAt: emailProvenAt ?? at,
      })),
    accountMade: ({ marketId }, requestId, sellerId) =>
      this.changeJourney(marketId, requestId, () => ({ sellerId })),
    hadAccount: ({ marketId }, requestId) =>
      this.changeJourney(marketId, requestId, () => ({ hadAccount: true })),
    startedSince: () => Promise.reject(new Error('not faked')),
    purgeStartedBefore: () => Promise.resolve(0),
  };

  readonly sellerSignUpRepository: SellerSignUpRequestRepository = {
    findByEmail: (market, emailNormalized) =>
      Promise.resolve(
        this.sellerSignUps.get(`${market.marketId}|${emailNormalized}`)?.request ?? null,
      ),
    findByBrowserTokenHash: (market, hash) =>
      Promise.resolve(
        [...this.sellerSignUps.values()].find(
          (entry) =>
            entry.holder === `browser:${hex(hash)}` && entry.request.marketId === market.marketId,
        )?.request ?? null,
      ),
    findById: (market, id) =>
      Promise.resolve(this.sellerSignUpEntry(market.marketId, id)?.request ?? null),
    replace: (market, request, holder, latest) => {
      const current = this.sellerSignUps.get(`${market.marketId}|${request.emailNormalized}`);
      if (
        latest !== null &&
        (current?.request.id !== latest.id ||
          (current.request.verifiedAt === null) !== (latest.verifiedAt === null))
      ) {
        return Promise.resolve(false);
      }
      this.sellerSignUps.set(`${market.marketId}|${request.emailNormalized}`, {
        request,
        holder: `${holder.kind}:${hex(holder.hash)}`,
        codeHash: null,
      });
      return Promise.resolve(true);
    },
    open: (market, referenceHash, browserTokenHash, now) => {
      const entry = [...this.sellerSignUps.values()].find(
        (candidate) =>
          candidate.holder === `reference:${hex(referenceHash)}` &&
          candidate.request.marketId === market.marketId &&
          Temporal.Instant.compare(candidate.request.expiresAt, now) > 0,
      );
      if (entry !== undefined) entry.holder = `browser:${hex(browserTokenHash)}`;
      return Promise.resolve(entry !== undefined);
    },
    storeCode: (market, id, codeHash, now) => {
      const entry = this.sellerSignUpEntry(market.marketId, id);
      const open =
        entry?.codeHash === null && Temporal.Instant.compare(entry.request.expiresAt, now) > 0;
      if (open) entry.codeHash = hex(codeHash);
      return this.changeSignUp(entry, () => open, { mailed: true });
    },
    reserveAttempt: (market, id, maxAttempts, now) => {
      const entry = this.sellerSignUpEntry(market.marketId, id);
      return this.changeSignUp(
        entry,
        ({ request, codeHash }) =>
          codeHash !== null &&
          request.attempts < maxAttempts &&
          request.verifiedAt === null &&
          Temporal.Instant.compare(request.expiresAt, now) > 0,
        { attempts: (entry?.request.attempts ?? 0) + 1 },
      );
    },
    codeMatches: (market, id, codeHash) =>
      Promise.resolve(this.sellerSignUpEntry(market.marketId, id)?.codeHash === hex(codeHash)),
    markVerified: (market, id, now) =>
      this.changeSignUp(
        this.sellerSignUpEntry(market.marketId, id),
        ({ request, codeHash }) =>
          codeHash !== null &&
          request.verifiedAt === null &&
          Temporal.Instant.compare(request.expiresAt, now) > 0,
        { verifiedAt: now },
      ),
    markCompleted: (market, id, now) =>
      this.changeSignUp(
        this.sellerSignUpEntry(market.marketId, id),
        ({ request }) => request.verifiedAt !== null && request.completedAt === null,
        { completedAt: now },
      ),
    purgeExpired: () => Promise.resolve(0),
  };

  readonly emailSignInCodeRepository: EmailSignInCodeRepository = {
    findByEmail: (market, emailNormalized) =>
      Promise.resolve(this.emailCodes.get(`${market.marketId}|${emailNormalized}`)?.code ?? null),
    findByBrowserTokenHash: (market, browserTokenHash) => {
      const wanted = hex(browserTokenHash);
      const found = [...this.emailCodes.values()].find(
        (entry) => entry.browserTokenHash === wanted && entry.code.marketId === market.marketId,
      );
      return Promise.resolve(found?.code ?? null);
    },
    findById: (market, id) =>
      Promise.resolve(this.emailCodeEntry(market.marketId, id)?.code ?? null),
    replace: (market, code, browserTokenHash) => {
      this.emailCodes.set(`${market.marketId}|${code.emailNormalized}`, {
        code: { ...code, mailed: false },
        browserTokenHash: hex(browserTokenHash),
        codeHash: null,
      });
      return Promise.resolve();
    },
    storeCode: (market, id, codeHash, now) => {
      const entry = this.emailCodeEntry(market.marketId, id);
      if (
        entry === undefined ||
        entry.codeHash !== null ||
        entry.code.verifiedAt !== null ||
        Temporal.Instant.compare(entry.code.expiresAt, now) <= 0
      ) {
        return Promise.resolve(false);
      }
      entry.codeHash = hex(codeHash);
      entry.code = { ...entry.code, mailed: true };
      return Promise.resolve(true);
    },
    reserveAttempt: (market, id, maxAttempts, now) => {
      const entry = this.emailCodeEntry(market.marketId, id);
      if (
        entry === undefined ||
        entry.codeHash === null ||
        entry.code.attempts >= maxAttempts ||
        entry.code.verifiedAt !== null ||
        Temporal.Instant.compare(entry.code.expiresAt, now) <= 0
      ) {
        return Promise.resolve(false);
      }
      entry.code = { ...entry.code, attempts: entry.code.attempts + 1 };
      return Promise.resolve(true);
    },
    codeMatches: (market, id, codeHash) => {
      const entry = this.emailCodeEntry(market.marketId, id);
      return Promise.resolve(entry?.codeHash != null && entry.codeHash === hex(codeHash));
    },
    markVerified: (market, id, now) => {
      const entry = this.emailCodeEntry(market.marketId, id);
      if (
        entry === undefined ||
        entry.codeHash === null ||
        entry.code.verifiedAt !== null ||
        Temporal.Instant.compare(entry.code.expiresAt, now) <= 0
      ) {
        return Promise.resolve(false);
      }
      entry.code = { ...entry.code, verifiedAt: now };
      return Promise.resolve(true);
    },
    markCompleted: (market, id, now, notAfter) => {
      const entry = this.emailCodeEntry(market.marketId, id);
      if (
        entry === undefined ||
        entry.code.verifiedAt === null ||
        entry.code.completedAt !== null ||
        (notAfter !== null && Temporal.Instant.compare(now, notAfter) > 0)
      ) {
        return Promise.resolve(false);
      }
      entry.code = { ...entry.code, completedAt: now };
      return Promise.resolve(true);
    },
    purgeExpired: () => Promise.resolve(0),
  };

  readonly invitationRepository: InvitationRepository = {
    removeAllOfSeller: (market, sellerId) => {
      const rows = [...this.invitations.values()].filter(
        (i) => i.marketId === market.marketId && i.sellerId === sellerId,
      );
      for (const row of rows) this.invitations.delete(row.id);
      return Promise.resolve(rows.length);
    },
    // The in-memory store runs one unit at a time, so the lock only records that it was taken.
    lockForAcceptance: (_market, id) => {
      this.invitationLocks.push(id);
      return Promise.resolve();
    },
    findById: (market, id) => {
      const state = this.invitations.get(id);
      return Promise.resolve(
        state === undefined || state.marketId !== market.marketId || state.kind === 'agent'
          ? null
          : Invitation.restore(state),
      );
    },
    findAgentInvitation: (market, id) => {
      const state = this.invitations.get(id);
      return Promise.resolve(
        state === undefined || state.marketId !== market.marketId || state.kind !== 'agent'
          ? null
          : Invitation.restore(state),
      );
    },
    findAgentInvitationByTokenHash: (market, tokenHash) => {
      const wanted = hex(tokenHash);
      const state = [...this.invitations.values()].find(
        (candidate) =>
          candidate.marketId === market.marketId &&
          candidate.kind === 'agent' &&
          candidate.tokenHash !== null &&
          hex(candidate.tokenHash) === wanted,
      );
      return Promise.resolve(state === undefined ? null : Invitation.restore(state));
    },
    findPendingAgentInvitationFor: (market, emailNormalized) => {
      const state = [...this.invitations.values()].find(
        (candidate) =>
          candidate.marketId === market.marketId &&
          candidate.state === 'pending' &&
          candidate.kind === 'agent' &&
          candidate.email?.normalized === emailNormalized,
      );
      return Promise.resolve(state === undefined ? null : Invitation.restore(state));
    },
    findByTokenHash: (market, tokenHash) => {
      const wanted = hex(tokenHash);
      const state = [...this.invitations.values()].find(
        (candidate) =>
          candidate.marketId === market.marketId &&
          candidate.kind !== 'agent' &&
          candidate.tokenHash !== null &&
          hex(candidate.tokenHash) === wanted,
      );
      return Promise.resolve(state === undefined ? null : Invitation.restore(state));
    },
    pendingAdminInvitations: (market, after, limit) =>
      Promise.resolve(
        [...this.invitations.values()]
          .filter(
            (candidate) =>
              candidate.marketId === market.marketId &&
              candidate.kind === 'admin' &&
              candidate.sellerId === null &&
              candidate.state === 'pending' &&
              (after === null || candidate.id > after),
          )
          .sort((a, b) => (a.id < b.id ? -1 : 1))
          .slice(0, limit)
          .map((state) => ({
            id: state.id,
            state: 'pending' as const,
            email: state.email?.typed ?? '',
            roleId: invitedRole(state.roleId),
            invitedByAccountId: state.invitedByAccountId,
            expiresAt: state.expiresAt,
            heldForApproval: state.heldForApproval,
            createdAt: state.createdAt,
          })),
      ),
    pendingStaffInvitations: (market, sellerId, after, limit) =>
      Promise.resolve(
        [...this.invitations.values()]
          .filter(
            (candidate) =>
              candidate.marketId === market.marketId &&
              candidate.kind === 'staff' &&
              candidate.sellerId === sellerId &&
              candidate.state === 'pending' &&
              (after === null || candidate.id > after),
          )
          .sort((a, b) => (a.id < b.id ? -1 : 1))
          .slice(0, limit)
          .map((state) => ({
            id: state.id,
            state: 'pending' as const,
            email: state.email?.typed ?? '',
            roleId: invitedRole(state.roleId),
            invitedByAccountId: state.invitedByAccountId,
            expiresAt: state.expiresAt,
            heldForApproval: state.heldForApproval,
            createdAt: state.createdAt,
          })),
      ),
    countPendingStaff: (market, sellerId) =>
      Promise.resolve(
        [...this.invitations.values()].filter(
          (candidate) =>
            candidate.marketId === market.marketId &&
            candidate.kind === 'staff' &&
            candidate.sellerId === sellerId &&
            candidate.state === 'pending',
        ).length,
      ),
    findPendingFor: (market, sellerId, emailNormalized) => {
      const state = [...this.invitations.values()].find(
        (candidate) =>
          candidate.marketId === market.marketId &&
          candidate.state === 'pending' &&
          candidate.kind !== 'agent' &&
          candidate.sellerId === sellerId &&
          candidate.email?.normalized === emailNormalized,
      );
      return Promise.resolve(state === undefined ? null : Invitation.restore(state));
    },
    findPendingOwnerInvitation: (market, sellerId) => {
      const state = [...this.invitations.values()].find(
        (candidate) =>
          candidate.marketId === market.marketId &&
          candidate.state === 'pending' &&
          candidate.kind === 'seller-owner' &&
          candidate.sellerId === sellerId,
      );
      return Promise.resolve(state === undefined ? null : Invitation.restore(state));
    },
    findPendingOwnerInvitationByEmail: (market, emailNormalized) => {
      const state = [...this.invitations.values()].find(
        (candidate) =>
          candidate.marketId === market.marketId &&
          candidate.state === 'pending' &&
          candidate.kind === 'seller-owner' &&
          candidate.email?.normalized === emailNormalized,
      );
      return Promise.resolve(state === undefined ? null : Invitation.restore(state));
    },
    add: (_market, invitation) => {
      const state = invitation.state;
      const clash = [...this.invitations.values()].some(
        (other) =>
          other.state === 'pending' &&
          other.marketId === state.marketId &&
          // The platform key holds admin invitations, agent ones have their own (agents A1).
          (other.kind === 'agent') === (state.kind === 'agent') &&
          ((other.sellerId === state.sellerId &&
            ((other.email !== null && other.email.normalized === state.email?.normalized) ||
              (state.kind === 'seller-owner' && other.kind === 'seller-owner'))) ||
            // invitations_market_id_email_seller_owner_pending_key (slice 9, Mojtaba Q5).
            (state.kind === 'seller-owner' &&
              other.kind === 'seller-owner' &&
              other.email?.normalized === state.email?.normalized)),
      );
      if (clash) return Promise.reject(new InvitationAlreadyPendingError());
      this.invitations.set(state.id, state);
      return Promise.resolve();
    },
    save: (_market, invitation) => {
      const state = invitation.state;
      if (state.version === invitation.persistedVersion) return Promise.resolve();
      if (this.invitations.get(state.id)?.version !== invitation.persistedVersion) {
        return Promise.reject(new StaleAggregateError('invitation', state.id));
      }
      this.invitations.set(state.id, state);
      return Promise.resolve();
    },
    purge: () => Promise.resolve(0),
  };

  readonly outbox: OutboxWriter = {
    append: (_context, events) => {
      this.events.push(...events);
      return Promise.resolve();
    },
  };

  /**
   * System requests' recorder without a database (Admin Inbox › System requests): every area is
   * off unless a test calls `review.review('people', 'high')`; the openings are kept in `opened`.
   */
  readonly review = new RecordingReview();

  /**
   * Identity's audit writer without a database: it records what it is given (the real writer
   * needs an open unit of the persistence layer; test/db/ covers it).
   */
  readonly audit: AuditWriter = {
    record: (context: CallContext, entry: AuditEntry) => {
      this.audits.push({
        ...entry,
        actor: context.actor.kind,
        marketId: context.market.marketId,
      });
      return Promise.resolve();
    },
  };

  /** The security events identity recorded, with the actor kind and Market of each. */
  readonly recordedSecurityEvents: (SecurityEventInput & {
    readonly actor: string;
    readonly marketId: string;
  })[] = [];

  /** Identity's security event recorder without a database (test/db/ covers the real one). */
  readonly securityEvents: SecurityEvents = {
    record: (context: CallContext, event: SecurityEventInput) => {
      this.recordedSecurityEvents.push({
        ...event,
        actor: context.actor.kind,
        marketId: context.market.marketId,
      });
      return Promise.resolve();
    },
  };

  /**
   * Identity's subject keys without a database (slice 7b): a stand-in with the port's contract
   * and none of its cryptography. "Ciphertext" names the Market, the subject and the field, so a
   * value bound to another one does not open; a destroyed subject answers `subject-key.destroyed`
   * and one that never had a key throws, as the service does (PF 4 rows 5 to 7).
   */
  readonly subjectKeyService: SubjectKeyService = {
    createKey: (_market: MarketContext, subject: Id) => {
      this.subjectKeys.set(subject, 'live');
      return Promise.resolve();
    },
    encrypt: (market: MarketContext, subject: Id, field: string, plain: string) =>
      this.keyed(subject, () => `fake1|${market.marketId}|${subject}|${field}|${plain}`),
    decrypt: (market: MarketContext, subject: Id, field: string, cipher: string) =>
      this.keyed(subject, () => {
        const [version, m, s, f, ...rest] = cipher.split('|');
        if (version !== 'fake1' || m !== market.marketId || s !== subject || f !== field) {
          throw new SubjectKeyIntegrityError('ciphertext-authentication');
        }
        return rest.join('|');
      }),
    hmac: (market: MarketContext, subject: Id, purpose: string, data: Uint8Array) =>
      this.keyed(subject, () =>
        createHmac('sha256', `${market.marketId}|${subject}|${purpose}`).update(data).digest('hex'),
      ),
    destroyKey: (_market: MarketContext, subject: Id) => {
      this.subjectKeys.set(subject, 'destroyed');
      return Promise.resolve();
    },
    hasHadKey: (_market: MarketContext, subject: Id) =>
      Promise.resolve(this.subjectKeys.has(subject)),
    isDestroyed: (_market: MarketContext, subject: Id) =>
      Promise.resolve(this.subjectKeys.get(subject) === 'destroyed'),
  };

  /** The second factor's secrets over the fake subject keys (the real adapter, slice 7b). */
  readonly secrets: SecondFactorSecrets = new SubjectKeySecondFactorSecrets(this.subjectKeyService);

  private keyed<T>(
    subject: Id,
    work: () => T,
  ): Promise<Result<T, { code: 'subject-key.destroyed' }>> {
    const key = this.subjectKeys.get(subject);
    if (key === undefined) return Promise.reject(new SubjectKeyMissingError());
    if (key === 'destroyed')
      return Promise.resolve(err({ code: 'subject-key.destroyed' as const }));
    try {
      return Promise.resolve(ok(work()));
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error('work failed'));
    }
  }

  readonly hasher: PasswordHasher = {
    hash: (plain: string): Promise<Result<string, PasswordHasherBusy>> => {
      if (this.busy) return Promise.resolve(err({ code: 'request.busy', retryAfterSeconds: 1 }));
      this.hashed += 1;
      return Promise.resolve(ok(fakeHashOf(plain)));
    },
    verify: (
      plain: string,
      stored: string | null,
    ): Promise<Result<PasswordVerification, PasswordHasherBusy>> => {
      if (this.busy) return Promise.resolve(err({ code: 'request.busy', retryAfterSeconds: 1 }));
      this.verified += 1;
      return Promise.resolve(
        ok({
          matches: stored !== null && stored === fakeHashOf(plain),
          needsRehash: this.needsRehash && stored === fakeHashOf(plain),
        }),
      );
    },
  };

  /** The recorded legal answers: only the one on Google One Tap, by `provider.oneTap`. */
  readonly legalTopics: LegalTopicGate = {
    isOpen: (_context, topic) =>
      Promise.resolve(topic === 'google-one-tap' && this.provider.oneTap),
  };

  /** Replaces every database port of identity, and the hasher, with these fakes. */
  override(builder: TestingModuleBuilder): TestingModuleBuilder {
    return builder
      .overrideProvider(PURGED_APPLICATIONS)
      .useValue(this.purgedApplications)
      .overrideProvider(SELLER_SIGN_UP_SWITCH)
      .useValue(this.signUpSwitch)
      .overrideProvider(LEGAL_TOPIC_GATE)
      .useValue(this.legalTopics)
      .overrideProvider(UNIT_OF_WORK)
      .useValue(this.unitOfWork)
      .overrideProvider(SYSTEM_REQUEST_RECORDER)
      .useValue(this.review)
      .overrideProvider(ACCOUNT_REPOSITORY)
      .useValue(this.accountRepository)
      .overrideProvider(EMAIL_CHANGE_STORE)
      .useValue(this.emailChangeStore)
      .overrideProvider(EMAIL_MARKS)
      .useValue(this.emailMarks)
      .overrideProvider(ACTING_SESSION_REPOSITORY)
      .useValue(this.acting)
      .overrideProvider(SESSION_REPOSITORY)
      .useValue(this.sessionRepository)
      .overrideProvider(STEP_UP_REPOSITORY)
      .useValue(this.stepUpRepository)
      .overrideProvider(THROTTLE_REPOSITORY)
      .useValue(this.throttleRepository)
      .overrideProvider(SIGN_IN_RECORD_REPOSITORY)
      .useValue(this.recordRepository)
      .overrideProvider(OUTBOX_WRITER)
      .useValue(this.outbox)
      .overrideProvider(AUDIT_WRITER)
      .useValue(this.audit)
      .overrideProvider(SECURITY_EVENTS)
      .useValue(this.securityEvents)
      .overrideProvider(ONE_TIME_LINK_REPOSITORY)
      .useValue(this.linkRepository)
      .overrideProvider(SELLER_ACCESS_REPOSITORY)
      .useValue(this.sellerAccessRepository)
      .overrideProvider(REVIEWER_CANDIDATE_READER)
      .useValue(this.reviewerCandidateReader)
      .overrideProvider(ADMIN_ACCOUNT_READER)
      .useValue(this.adminAccountReader)
      .overrideProvider(SELLER_TEAM_READER)
      .useValue(this.sellerTeamReader)
      .overrideProvider(SELLER_ACCOUNT_READER)
      .useValue(this.sellerAccountReader)
      .overrideProvider(ACCESS_DECISION_REPOSITORY)
      .useValue(this.decisionRepository)
      .overrideProvider(REAPPLY_ALLOWANCE_REPOSITORY)
      .useValue(this.reapplyAllowanceRepository)
      .overrideProvider(SELLER_MEMBERSHIP_REPOSITORY)
      .useValue(this.membershipRepository)
      .overrideProvider(TEAM_ACCESS_REPOSITORY)
      .useValue(this.teamAccessRepository)
      .overrideProvider(ROLE_REPOSITORY)
      .useValue(this.roleRepository)
      .overrideProvider(ROLE_ASSIGNMENT_REPOSITORY)
      .useValue(this.assignmentRepository)
      .overrideProvider(ROLE_GRANT_READER)
      .useValue(this.grantReader)
      .overrideProvider(SECOND_FACTOR_REPOSITORY)
      .useValue(this.factorRepository)
      .overrideProvider(SIGN_IN_CHALLENGE_REPOSITORY)
      .useValue(this.challengeRepository)
      .overrideProvider(CREDIT_CONFIRMATION_REPOSITORY)
      .useValue(this.creditConfirmationRepository)
      .overrideProvider(EMAIL_SIGN_IN_CODE_REPOSITORY)
      .useValue(this.emailSignInCodeRepository)
      .overrideProvider(SELLER_SIGN_UP_REQUEST_REPOSITORY)
      .useValue(this.sellerSignUpRepository)
      .overrideProvider(SELLER_SIGN_UP_JOURNEY_REPOSITORY)
      .useValue(this.sellerSignUpJourneyRepository)
      .overrideProvider(INVITATION_REPOSITORY)
      .useValue(this.invitationRepository)
      .overrideProvider(MAIL_TRANSPORT)
      .useValue(this.mailTransport)
      .overrideProvider(SECOND_FACTOR_SECRETS)
      .useValue(this.secrets)
      .overrideProvider(PASSWORD_HASHER)
      .useValue(this.hasher)
      .overrideProvider(ONE_TAP_TOKEN_REPOSITORY)
      .useValue(this.oneTapTokenRepository)
      .overrideProvider(EXTERNAL_IDENTITY_REPOSITORY)
      .useValue(this.externalIdentityRepository)
      .overrideProvider(SIGN_UP_SOURCE_REPOSITORY)
      .useValue(this.signUpSourceRepository)
      .overrideProvider(SIGN_IN_PROVIDERS_PORT)
      .useValue(this.signInProviders)
      .overrideProvider(SIGN_IN_METHOD_SWITCHES_PORT)
      .useValue(this.signInSwitches)
      .overrideProvider(AGENT_ACCESS_READER)
      .useValue(this.agentAccessReader)
      .overrideProvider(AGENT_ACCESS_WRITER)
      .useValue(this.agentAccessWriter);
  }
}
