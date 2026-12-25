import type { CallContext, IdGenerator, Temporal } from '@mondapac/shared-kernel';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import {
  codeCapLevelAt,
  popupHourlyCap,
  type EmailCodePolicy,
  type EmailCodeSource,
} from '../../domain/email-sign-in-code';
import { EmailCodeCapAlerted } from '../../domain/events';
import {
  reservationVerdict,
  type ThrottleReservation,
  type ThrottleRule,
} from '../../domain/throttle';
import type { ThrottleKeys } from '../ports/session-secrets';
import type { ThrottleRepository } from '../ports/throttle.repository';

/** The fixed key of the Market's `email-code.global` counter (one row per Market). */
export const GLOBAL_EMAIL_CODE_KEY = 'email-code.global';

/** The key of the sign-up popup's share: one row for each window of the Market's counter. */
export const popupShareKey = (windowStartedAt: Temporal.Instant): string =>
  `email-code.popup:${windowStartedAt.epochMilliseconds}`;

export interface CodeMailCapDependencies {
  readonly throttles: ThrottleRepository;
  readonly keys: ThrottleKeys;
  readonly outbox: OutboxWriter;
  readonly ids: IdGenerator;
}

/** Whether a code may be mailed, and which cap refused it. */
export type CodeMailCapVerdict =
  { readonly allowed: true } | { readonly allowed: false; readonly refusedBy: 'market' | 'popup' };

/**
 * Counts one mailed code on the Market's hourly cap, in the caller's open unit. Every code mail of
 * the Market goes through here: sign-in codes and the store credit confirmation.
 *
 * A code asked for in the sign-up popup is also counted on the popup's share of the cap. The share
 * belongs to one window of the Market's counter (its key names the window's start), so the popup
 * can never take more than its share of the codes of that hour. A request the share refuses gives
 * its place on the Market's counter back: when the popup has used its share, log-in at checkout
 * goes on. The Market's counter is always taken first, so two units never wait in a cycle.
 *
 * An alert ({@link EmailCodeCapAlerted}) is recorded with the request that brings the Market's
 * counter to half and to 80% of the cap, and with the first one the cap or the popup's share
 * refuses: each at most once a window, as the counter passes a number once.
 */
export async function reserveCodeMail(
  deps: CodeMailCapDependencies,
  context: CallContext,
  policy: EmailCodePolicy,
  source: EmailCodeSource,
  now: Temporal.Instant,
): Promise<CodeMailCapVerdict> {
  const { market } = context;
  const count = async (key: string, limit: number) => {
    const rule: ThrottleRule = { limit, windowMinutes: 60, blockMinutes: 0 };
    const [reservation] = await deps.throttles.reserve(
      market,
      [
        {
          kind: 'email-code.global',
          keyHash: deps.keys.origin(market, key),
          accountKey: null,
          rule,
        },
      ],
      now,
    );
    return {
      reservation: reservation!,
      allowed: reservationVerdict([{ reservation: reservation!, rule }], now).allowed,
    };
  };
  const alert = async (share: 'market' | 'popup', reservation: ThrottleReservation) => {
    const limit = share === 'market' ? policy.hourlyCap : popupHourlyCap(policy);
    const level = codeCapLevelAt(reservation.attempts, limit);
    // The popup using its share up is told; its way there is not (the Market's own alerts are).
    if (level === null || (share === 'popup' && level !== 'reached')) return;
    await deps.outbox.append(context, [
      EmailCodeCapAlerted.record({
        aggregateId: deps.ids.next<'EmailCodeCapAlert'>(),
        aggregateVersion: 1,
        occurredAt: now,
        payload: { share, level },
      }),
    ]);
  };

  const whole = await count(GLOBAL_EMAIL_CODE_KEY, policy.hourlyCap);
  if (whole.allowed && source === 'popup') {
    const share = await count(
      popupShareKey(whole.reservation.windowStartedAt),
      popupHourlyCap(policy),
    );
    if (!share.allowed) {
      await deps.throttles.release(market, [whole.reservation]);
      await alert('popup', share.reservation);
      return { allowed: false, refusedBy: 'popup' };
    }
  }
  await alert('market', whole.reservation);
  return whole.allowed ? { allowed: true } : { allowed: false, refusedBy: 'market' };
}
