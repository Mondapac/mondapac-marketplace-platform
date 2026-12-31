import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { RetentionPeriods } from '../../../../platform/retention/retention-periods';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ALL_INVITATION_KINDS, type InvitationKind } from '../../domain/invitation';
import { lastPurgedSignUpDay } from '../../domain/sign-up-source';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { endActingSessions } from '../acting/end-acting-sessions';
import type { ActingSessionRepository } from '../ports/acting-session.repository';
import type { EmailMarks } from '../accounts/email-marks';
import type { EmailChangeStore } from '../ports/account.repository';
import type { CreditConfirmationRepository } from '../ports/credit-confirmation.repository';
import type { EmailSignInCodeRepository } from '../ports/email-sign-in-code.repository';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { InvitationRepository } from '../ports/invitation.repository';
import type { OneTapTokenRepository } from '../ports/one-tap-token.repository';
import type { OneTimeLinkRepository } from '../ports/one-time-link.repository';
import type { SellerSignUpJourneyRepository } from '../ports/seller-sign-up-journey.repository';
import type { SellerSignUpRequestRepository } from '../ports/seller-sign-up-request.repository';
import type { SessionRepository } from '../ports/session.repository';
import type { SignInChallengeRepository } from '../ports/sign-in-challenge.repository';
import type { SignUpSourceRepository } from '../ports/sign-up-source.repository';
import type { SignInRecordRepository } from '../ports/sign-in-record.repository';
import type { ThrottleRepository } from '../ports/throttle.repository';
import { SELLER_SIGN_UP_KEPT_DAYS } from '../../contracts/seller-sign-up-journeys.facade';
import { signUpDayOf } from '../sign-up/sign-up-source-days';

/** A session row leaves 30 days after its absolute expiry (data design 3.4; M6, H8). */
export const SESSION_KEPT_AFTER_EXPIRY_HOURS = 30 * 24;
/** Throttle rows whose window started more than 48 hours ago and that are not blocked (3.5). */
export const THROTTLE_KEPT_HOURS = 48;
/** Links leave a day after they were consumed or expired (data design 9; slice 3). */
export const LINK_KEPT_AFTER_SPENT_HOURS = 24;
/** The longest `identity.sellerSignUpCode.passwordWindowMinutes` a Market may set. */
const LONGEST_PASSWORD_WINDOW_MINUTES = 60;
/** At most this many one-day deletes of sign-in records per run; the next run continues. */
export const MAX_RECORD_DAYS_PER_RUN = 400;
/** Accepted and revoked invitations leave 30 days after the decision (data design 9; slice 7). */
export const INVITATION_KEPT_AFTER_DECISION_HOURS = 30 * 24;

export interface PurgeExpiredOutput {
  readonly sessions: number;
  readonly throttles: number;
  readonly signInRecords: number;
  readonly links: number;
  readonly challenges: number;
  readonly invitations: number;
  /** Pending email changes cleared because their link's lifetime has passed (when wired). */
  readonly pendingEmails?: number;
  /** Buyer sign-in phase 1: sign-in code requests that can no longer be used. */
  readonly emailCodes?: number;
  /** ADR-0071 decision 6: seller sign-up requests that can no longer be used. */
  readonly sellerSignUps?: number;
  /** Marketing 3.2 (R22): marks of erased accounts' addresses past their retention. */
  readonly emailMarks?: number;
  /** Marketing 3.1e: expired credit confirmation codes. */
  readonly creditCodes?: number;
  /** Guest sign-up 1.2: source rows past their 34 days, rolled up or not. */
  readonly signUpSources?: number;
  /** Seller sign-up 4.2: seller sign-ups started more than 35 days ago. */
  readonly sellerSignUpJourneys?: number;
  /** Guest sign-up phase 4: used One Tap nonces and confirm tickets past their time. */
  readonly oneTapTokens?: number;
  /** SEL-08: openings of a seller's panel deleted 30 days after they expired. */
  readonly actingSessions?: number;
}

export type PurgeExpiredFailure = { readonly code: 'access.denied' };

export interface PurgeExpiredDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sessions: SessionRepository;
  readonly throttles: ThrottleRepository;
  readonly records: SignInRecordRepository;
  readonly links: OneTimeLinkRepository;
  readonly challenges: SignInChallengeRepository;
  readonly invitations: InvitationRepository;
  readonly policy: IdentityMarketPolicy;
  readonly retention: Pick<RetentionPeriods, 'toDeleteBy'>;
  readonly clock: Clock;
  /**
   * Customers admin email change: a pending address lapses with its link (Hassan's answer 3) and
   * is cleared here; absent in tests that do not cover it.
   */
  readonly emailChanges?: EmailChangeStore;
  /** Buyer sign-in phase 1: the sign-in code requests (absent in tests that predate them). */
  readonly emailSignInCodes?: EmailSignInCodeRepository;
  /** ADR-0071 decision 6: the seller sign-up requests (absent in tests that predate them). */
  readonly sellerSignUps?: SellerSignUpRequestRepository;
  /** Marketing 3.2: the marks of erased accounts' addresses (absent in tests that predate them). */
  readonly emailMarks?: EmailMarks;
  /** Marketing 3.1e: the credit confirmation codes (absent in tests that predate them). */
  readonly creditConfirmations?: CreditConfirmationRepository;
  /** Guest sign-up 1.2: where accounts were created (absent in tests that predate it). */
  readonly signUpSources?: SignUpSourceRepository;
  /** Seller sign-up 4.2: how far seller sign-ups got (absent in tests that predate it). */
  readonly sellerSignUpJourneys?: SellerSignUpJourneyRepository;
  /** Guest sign-up phase 4: the One Tap nonces and tickets (absent in tests that predate them). */
  readonly oneTapTokens?: OneTapTokenRepository;
  /** SEL-08 (absent in tests that predate it): openings of a seller's panel past their time. */
  readonly acting?: ActingSessionRepository;
  readonly audit?: AuditWriter;
}

const logger = new Logger('PurgeExpired');

/**
 * `identity.purge-expired` (identity design 12.2; data design 3.4 to 3.6, 9): for one Market,
 * deletes only what is already invalid, so it is safe to run twice and concurrently (PN4):
 *
 * - sessions 30 days past their absolute expiry;
 * - throttle counters whose window started more than 48 hours ago and that are not blocked;
 * - sign-in records older than the law rule `sign-in-records` (ADR-0076), one day of `occurred_at`
 *   per statement, from the oldest; the rule and its hold are read again before each day;
 * - the marks of erased accounts' addresses past the time each carries, unless the law rule
 *   `email-mark` is on hold or cannot be read;
 * - one-time links consumed or expired for a day (slice 3);
 * - sign-in challenges past their expiry; pending invitations past their expiry; accepted and
 *   revoked invitations 30 days after the decision (slice 7); pending invitations never
 *   dispatched, once older than their kind's lifetime from Market configuration (slice 7b, Ali's
 *   ruling 4; a kind without a configured lifetime is left alone);
 * - where accounts were created, 34 days after their UTC day, also when the daily roll-up never
 *   counted them (guest sign-up PR 1.2);
 * - how far seller sign-ups got, 35 days after they started (seller sign-up 4.2);
 * - used One Tap nonces and confirm tickets past their time (guest sign-up phase 4).
 *
 * It also ends the openings of a seller's panel whose time ran out, each with its audit row, and
 * deletes them 30 days later (SEL-08, ADR-0088).
 *
 * Each statement runs in its own short unit. Rule `system`: run by the hourly job only.
 */
export class PurgeExpired extends UseCase<
  Record<string, never>,
  PurgeExpiredOutput,
  PurgeExpiredFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.purge-expired',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PurgeExpiredDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<PurgeExpiredOutput, PurgeExpiredFailure>> {
    const { market } = context;
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { unitOfWork, sessions, throttles, records, links, clock } = this.deps;
    const now = clock.now();

    // First: a later step that keeps throwing must not keep these rows past their 35 days.
    const signUpSources = this.deps.signUpSources;
    const purgedSources =
      signUpSources === undefined
        ? null
        : await unitOfWork.run(market, async () =>
            ok(await signUpSources.purgeUntil(market, lastPurgedSignUpDay(signUpDayOf(now)))),
          );

    const journeys = this.deps.sellerSignUpJourneys;
    const purgedJourneys =
      journeys === undefined
        ? null
        : await unitOfWork.run(market, async () =>
            ok(
              await journeys.purgeStartedBefore(
                market,
                now.subtract({ hours: SELLER_SIGN_UP_KEPT_DAYS * 24 }),
              ),
            ),
          );

    if (purgedSources?.ok && purgedSources.value > 0) {
      // The roll-up deletes these rows on day 30, so some left for the purge may never have been
      // counted. Said here, before a later step can throw.
      logger.warn({
        msg: 'identity.sign-up-sources-lost',
        rows: purgedSources.value,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }

    // Before the admin sessions: deleting one takes its openings with it (cascade), and an opening
    // that nobody ended must first get its `closed` audit row.
    const { acting, audit } = this.deps;
    const purgedActing =
      acting === undefined || audit === undefined
        ? null
        : await unitOfWork.run(market, async () => {
            await endActingSessions({ acting, audit }, context, { expiredAt: now }, 'expired', now);
            return ok(
              await acting.purgeExpired(
                market,
                now.subtract({ hours: SESSION_KEPT_AFTER_EXPIRY_HOURS }),
              ),
            );
          });
    const purgedSessions = await unitOfWork.run(market, async () =>
      ok(
        await sessions.purgeExpired(
          market,
          now.subtract({ hours: SESSION_KEPT_AFTER_EXPIRY_HOURS }),
        ),
      ),
    );
    const purgedThrottles = await unitOfWork.run(market, async () =>
      ok(await throttles.purge(market, now.subtract({ hours: THROTTLE_KEPT_HOURS }), now)),
    );

    const { retention } = this.deps;
    let purgedRecords = 0;
    const oldest = await unitOfWork.run(market, async () => ok(await records.oldest(market)), {
      readOnly: true,
    });
    let from = oldest.ok ? oldest.value : null;
    for (let day = 0; from !== null && day < MAX_RECORD_DAYS_PER_RUN; day += 1) {
      const kept = await retention.toDeleteBy(context, 'sign-in-records');
      if (kept === null) break;
      const cutoff = now.subtract({ hours: kept.days * 24 });
      if (Temporal.Instant.compare(from, cutoff) >= 0) break;
      const dayEnd = from.add({ hours: 24 });
      const to = Temporal.Instant.compare(dayEnd, cutoff) < 0 ? dayEnd : cutoff;
      const start = from;
      const deleted = await unitOfWork.run(market, async () =>
        ok(await records.deleteBetween(market, start, to)),
      );
      purgedRecords += deleted.ok ? deleted.value : 0;
      from = to;
    }

    const purgedLinks = await unitOfWork.run(market, async () =>
      ok(await links.purgeSpent(market, now.subtract({ hours: LINK_KEPT_AFTER_SPENT_HOURS }))),
    );

    const purgedChallenges = await unitOfWork.run(market, async () =>
      ok(await this.deps.challenges.purgeExpired(market, now)),
    );
    // Ali's ruling 4 (slice 7b, item G): a never-dispatched pending invitation goes once it is
    // older than its kind's lifetime; a kind the Market does not configure is left alone.
    const undispatchedCreatedBefore: Partial<Record<InvitationKind, Temporal.Instant>> = {};
    for (const kind of ALL_INVITATION_KINDS) {
      const minutes = this.deps.policy.invitationLifetimeMinutes(market, kind);
      if (minutes !== null) undispatchedCreatedBefore[kind] = now.subtract({ minutes });
    }
    const purgedInvitations = await unitOfWork.run(market, async () =>
      ok(
        await this.deps.invitations.purge(
          market,
          now,
          now.subtract({ hours: INVITATION_KEPT_AFTER_DECISION_HOURS }),
          undispatchedCreatedBefore,
        ),
      ),
    );

    const emailChanges = this.deps.emailChanges;
    const changeLifetime = this.deps.policy.linkLifetimeMinutes(market, 'confirm-email-change');
    const purgedPending =
      emailChanges === undefined || changeLifetime === null
        ? null
        : await unitOfWork.run(market, async () =>
            ok(
              await emailChanges.clearLapsedPendingEmails(
                market,
                now.subtract({ minutes: changeLifetime }),
              ),
            ),
          );
    const codes = this.deps.emailSignInCodes;
    const codePolicy = this.deps.policy.emailCodePolicy(market);
    const purgedCodes =
      codes === undefined || codePolicy === null
        ? null
        : await unitOfWork.run(market, async () =>
            ok(
              await codes.purgeExpired(
                market,
                now,
                now.subtract({ minutes: codePolicy.signUpWindowMinutes }),
              ),
            ),
          );
    const signUps = this.deps.sellerSignUps;
    // Names and addresses go also where the Market no longer has the code rules (Hassan L1).
    const signUpWindow =
      this.deps.policy.sellerSignUpCodePolicy(market)?.passwordWindowMinutes ??
      LONGEST_PASSWORD_WINDOW_MINUTES;
    const purgedSignUps =
      signUps === undefined
        ? null
        : await unitOfWork.run(market, async () =>
            ok(await signUps.purgeExpired(market, now.subtract({ minutes: signUpWindow }))),
          );
    const marks = this.deps.emailMarks;
    const purgedMarks =
      marks === undefined || (await retention.toDeleteBy(context, 'email-mark')) === null
        ? null
        : await unitOfWork.run(market, async () => ok(await marks.purgeExpired(market, now)));
    const creditConfirmations = this.deps.creditConfirmations;
    const purgedCreditCodes =
      creditConfirmations === undefined
        ? null
        : await unitOfWork.run(market, async () =>
            ok(await creditConfirmations.purgeExpired(market, now)),
          );
    // Also where the Market has One Tap off now: a ticket holds an address.
    const oneTapTokens = this.deps.oneTapTokens;
    const purgedOneTap =
      oneTapTokens === undefined
        ? null
        : await unitOfWork.run(market, async () =>
            ok(await oneTapTokens.purgeExpired(market, now)),
          );
    return ok({
      ...(purgedActing === null
        ? {}
        : { actingSessions: purgedActing.ok ? purgedActing.value : 0 }),
      ...(purgedOneTap === null ? {} : { oneTapTokens: purgedOneTap.ok ? purgedOneTap.value : 0 }),
      ...(purgedSources === null
        ? {}
        : { signUpSources: purgedSources.ok ? purgedSources.value : 0 }),
      ...(purgedMarks === null ? {} : { emailMarks: purgedMarks.ok ? purgedMarks.value : 0 }),
      ...(purgedCreditCodes === null
        ? {}
        : { creditCodes: purgedCreditCodes.ok ? purgedCreditCodes.value : 0 }),
      ...(purgedSignUps === null
        ? {}
        : { sellerSignUps: purgedSignUps.ok ? purgedSignUps.value : 0 }),
      ...(purgedJourneys === null
        ? {}
        : { sellerSignUpJourneys: purgedJourneys.ok ? purgedJourneys.value : 0 }),
      ...(purgedCodes === null ? {} : { emailCodes: purgedCodes.ok ? purgedCodes.value : 0 }),
      ...(purgedPending === null
        ? {}
        : { pendingEmails: purgedPending.ok ? purgedPending.value : 0 }),
      sessions: purgedSessions.ok ? purgedSessions.value : 0,
      throttles: purgedThrottles.ok ? purgedThrottles.value : 0,
      signInRecords: purgedRecords,
      links: purgedLinks.ok ? purgedLinks.value : 0,
      challenges: purgedChallenges.ok ? purgedChallenges.value : 0,
      invitations: purgedInvitations.ok ? purgedInvitations.value : 0,
    });
  }
}
