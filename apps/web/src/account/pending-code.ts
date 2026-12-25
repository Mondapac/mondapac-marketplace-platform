// The emailed code this tab last asked for, so that checkout can go on with it instead of mailing
// another one: after a code asked for in the popup or the log-in dialog, or after a reload while the
// buyer was in their mailbox. It holds the address and the times, never a code; the proof stays the
// browser's code cookie, which no script can read. It lives in this tab (sessionStorage) for as long
// as the code works, ten minutes at most, and goes when the buyer signs in, signs out or changes the
// email.

const KEY = 'mp.email-code';
const MAX_AGE_SECONDS = 10 * 60;
/** Longer than any address the API takes: a value past it was not written here. */
const EMAIL_MAX = 320;

/** A code that may still work. */
export interface PendingCode {
  readonly email: string;
  /** Seconds until "Send a new code" works; 0 when it does already. */
  readonly resendIn: number;
}

/** Keeps the request the API just answered. */
export function keepPendingCode(
  email: string,
  sent: { readonly expiresInSeconds: number; readonly resendAfterSeconds: number },
): void {
  const now = Date.now();
  const lifetime = Math.min(sent.expiresInSeconds, MAX_AGE_SECONDS);
  try {
    window.sessionStorage.setItem(
      KEY,
      JSON.stringify({
        email,
        at: now,
        until: now + lifetime * 1000,
        resendAt: now + sent.resendAfterSeconds * 1000,
      }),
    );
  } catch {
    // Storage is blocked: the buyer asks for a code again.
  }
}

/** The request that may still be answered; null when there is none, it ended or it is damaged. */
export function readPendingCode(): PendingCode | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (raw === null) return null;
    const value: unknown = JSON.parse(raw);
    if (typeof value === 'object' && value !== null) {
      const { email, at, until, resendAt } = value as Record<string, unknown>;
      const now = Date.now();
      if (
        typeof email === 'string' &&
        email !== '' &&
        email.length <= EMAIL_MAX &&
        typeof at === 'number' &&
        typeof until === 'number' &&
        typeof resendAt === 'number' &&
        at <= now &&
        now < until &&
        until - at <= MAX_AGE_SECONDS * 1000
      )
        return {
          email,
          resendIn: Math.min(MAX_AGE_SECONDS, Math.max(0, Math.ceil((resendAt - now) / 1000))),
        };
    }
  } catch {
    // Blocked or not JSON: dropped below.
  }
  clearPendingCode();
  return null;
}

export function clearPendingCode(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to clear.
  }
}
