import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Population, Temporal } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { reservationVerdict, type ThrottleReservation } from '../../domain/throttle';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { ThrottleKeys } from '../ports/session-secrets';
import type { ThrottleCounter, ThrottleRepository } from '../ports/throttle.repository';

export interface MailAttemptDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly throttles: ThrottleRepository;
  readonly keys: ThrottleKeys;
  readonly policy: IdentityMarketPolicy;
}

/** What {@link reserveMailAttempt} counted: whether a mail may go, and the address's count. */
export interface MailAttempt {
  readonly allowed: boolean;
  /** For {@link releaseMailAttempt}; null when nothing is counted on the address any more. */
  readonly address: ThrottleReservation | null;
}

/**
 * Counts one mail-causing request on `mail.account` (the address, per population) and
 * `mail.origin`, in a short READ COMMITTED unit of its own (identity design 6.7, 6.8; Hassan L4),
 * and answers whether a mail may go: the verdict of the reservations that unit returned, carried
 * into the caller's later unit (Mojtaba, item 3). The request itself is never refused by it.
 * Throws when the counters are unreachable; the caller decides how that fails.
 */
export async function reserveMailAttempt(
  deps: MailAttemptDependencies,
  context: CallContext,
  population: Population,
  emailNormalized: string,
  origin: string,
  now: Temporal.Instant,
): Promise<MailAttempt> {
  const { market } = context;
  const rules = deps.policy.mailThrottles(market);
  const accountKey = deps.keys.account(market, population, emailNormalized);
  const counters: readonly ThrottleCounter[] = [
    { kind: 'mail.account', keyHash: accountKey, accountKey, rule: rules.account },
    {
      kind: 'mail.origin',
      keyHash: deps.keys.origin(market, origin),
      accountKey: null,
      rule: rules.origin,
    },
  ];
  const counted = await deps.unitOfWork.run<MailAttempt, never>(market, async () => {
    const reservations = await deps.throttles.reserve(market, counters, now);
    const reserved = reservations.map((reservation, index) => ({
      reservation,
      rule: counters[index]!.rule,
    }));
    const allowed = reservationVerdict(reserved, now).allowed;
    // Refused by the origin's limit: no mail goes, so the address is not charged. Otherwise one
    // origin past its limit could use up the mails of any address it names (Hassan).
    if (!reservationVerdict([reserved[1]!], now).allowed) {
      await deps.throttles.release(market, [reservations[0]!]);
      return ok({ allowed, address: null });
    }
    return ok({ allowed, address: reservations[0]! });
  });
  return counted.ok ? counted.value : { allowed: false, address: null };
}

/** {@link reserveMailAttempt} for a caller that never gives a count back: only the verdict. */
export async function countMailAttempt(
  ...args: Parameters<typeof reserveMailAttempt>
): Promise<boolean> {
  return (await reserveMailAttempt(...args)).allowed;
}

/**
 * Gives the address its count back, in the caller's open unit: no mail went, and not because of
 * the address's own limit. The origin's count stays, so asking again and again still ends there.
 */
export async function releaseMailAttempt(
  deps: Pick<MailAttemptDependencies, 'throttles'>,
  context: CallContext,
  attempt: MailAttempt,
): Promise<void> {
  if (attempt.address !== null) await deps.throttles.release(context.market, [attempt.address]);
}
