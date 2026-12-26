import type { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result, Temporal } from '@mondapac/shared-kernel';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { EmailAddress } from '../../domain/email-address';
import { resendAllowed } from '../../domain/email-sign-in-code';
import { SellerSignUpCodeRequested } from '../../domain/events';
import {
  passwordWindowLeft,
  requestSellerSignUp,
  type SellerSignUpCodePolicy,
} from '../../domain/seller-sign-up-request';
import { reservationVerdict, type ThrottleRule } from '../../domain/throttle';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { SellerSignUpJourneyRepository } from '../ports/seller-sign-up-journey.repository';
import type {
  SellerSignUpHolder,
  SellerSignUpRequestRepository,
} from '../ports/seller-sign-up-request.repository';
import type { ThrottleKeys } from '../ports/session-secrets';
import type { ThrottleRepository } from '../ports/throttle.repository';
import { releaseMailAttempt, reserveMailAttempt } from '../sign-up/mail-attempt';

/** The fixed key of the Market's hourly counter of seller sign-up codes, apart from the buyers'. */
export const SELLER_SIGN_UP_CODE_KEY = 'email-code.seller-sign-up';

export interface RequestSignUpCodeDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sellerSignUps: SellerSignUpRequestRepository;
  readonly sellerSignUpJourneys: SellerSignUpJourneyRepository;
  readonly throttles: ThrottleRepository;
  readonly keys: ThrottleKeys;
  readonly outbox: OutboxWriter;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

export interface SignUpCodeRequest {
  readonly email: EmailAddress;
  readonly displayName: string;
  /** The IPv4 address or the IPv6 /64 of the client: the `mail.origin` key. */
  readonly origin: string;
  /** Who holds the new request: a new reference, or the browser that asks for a new code. */
  readonly holder: SellerSignUpHolder;
}

/**
 * `requested`: the request is stored and its code will be mailed. `held`: a limit held it, and
 * nothing changed. `gone`: the browser's request was replaced or verified meanwhile, so it may not
 * take a new code.
 */
export type SignUpCodeOutcome = 'requested' | 'held' | 'gone';

/**
 * Stores a seller sign-up request and asks for its code (ADR-0071 decision 6), for the public page
 * and for "send a new code". It never reads an account, so neither its outcome nor its work tells
 * whether the address has one.
 *
 * 1. The mail counters of the seller population, in a unit of their own (`reserveMailAttempt`):
 *    `mail.account` (3 an hour per address) and `mail.origin`.
 * 2. One unit: the resend gap, a password that is being chosen after a right code, then the Market's
 *    hourly cap of seller sign-up codes. Only when all let it go is the address's request replaced
 *    and the event recorded, with the sign-up in reporting's funnel (4.2). A request that one of these holds gives the address its count back.
 *
 * Throws when a store cannot be reached; the caller answers `access.unavailable`.
 */
export async function requestSignUpCode(
  deps: RequestSignUpCodeDependencies,
  logger: Logger,
  context: CallContext,
  policy: SellerSignUpCodePolicy,
  request: SignUpCodeRequest,
): Promise<SignUpCodeOutcome> {
  const { market } = context;
  const { email, holder } = request;
  const now = deps.clock.now();
  const attempt = await reserveMailAttempt(
    deps,
    context,
    'seller',
    email.normalized,
    request.origin,
    now,
  );
  const run = await deps.unitOfWork.run(
    market,
    async (): Promise<Result<SignUpCodeOutcome, never>> => {
      const latest = await deps.sellerSignUps.findByEmail(market, email.normalized);
      if (holder.kind === 'browser') {
        const own = await deps.sellerSignUps.findByBrowserTokenHash(market, holder.hash);
        if (own === null || own.id !== latest?.id || own.verifiedAt !== null) {
          await releaseMailAttempt(deps, context, attempt);
          return ok('gone');
        }
      }
      if (
        !resendAllowed(latest, policy, now) ||
        // The right code was entered and the password is being chosen: nobody who only knows the
        // address may end that (Hassan M1).
        (latest !== null && passwordWindowLeft(latest, policy, now) !== null)
      ) {
        await releaseMailAttempt(deps, context, attempt);
        return ok('held');
      }
      if (!attempt.allowed) return ok('held');
      if (!(await reserveHourlyCode(deps, context, policy, now))) {
        logger.error({
          msg: 'identity.seller-sign-up-code.hourly-cap-reached',
          alarm: 'abuse',
          marketId: market.marketId,
          correlationId: context.correlationId,
        });
        await releaseMailAttempt(deps, context, attempt);
        return ok('held');
      }
      const created = requestSellerSignUp({
        id: deps.ids.next<'SellerSignUpRequest'>(),
        marketId: market.marketId,
        emailTyped: email.typed,
        emailNormalized: email.normalized,
        displayName: request.displayName,
        policy,
        now,
      });
      if (!(await deps.sellerSignUps.replace(market, created, holder, latest))) {
        // Verified or replaced since it was read.
        await releaseMailAttempt(deps, context, attempt);
        return ok(holder.kind === 'browser' ? 'gone' : 'held');
      }
      await deps.sellerSignUpJourneys.asked(market, {
        id: deps.ids.next<'SellerSignUpJourney'>(),
        requestId: created.id,
        replaces: latest?.id ?? null,
        at: now,
      });
      await deps.outbox.append(context, [
        SellerSignUpCodeRequested.record({
          aggregateId: created.id,
          aggregateVersion: 1,
          occurredAt: now,
          payload: { requestId: created.id },
        }),
      ]);
      return ok('requested');
    },
  );
  if (!run.ok) throw new Error('requestSignUpCode: the unit failed');
  return run.value;
}

/** Counts one code on the Market's hourly cap of seller sign-up codes; false when it is used up. */
async function reserveHourlyCode(
  deps: Pick<RequestSignUpCodeDependencies, 'throttles' | 'keys'>,
  context: CallContext,
  policy: SellerSignUpCodePolicy,
  now: Temporal.Instant,
): Promise<boolean> {
  const { market } = context;
  const rule: ThrottleRule = { limit: policy.hourlyCap, windowMinutes: 60, blockMinutes: 0 };
  const [reservation] = await deps.throttles.reserve(
    market,
    [
      {
        kind: 'email-code.global',
        keyHash: deps.keys.origin(market, SELLER_SIGN_UP_CODE_KEY),
        accountKey: null,
        rule,
      },
    ],
    now,
  );
  return reservationVerdict([{ reservation: reservation!, rule }], now).allowed;
}
