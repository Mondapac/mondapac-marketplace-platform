// The emailed code this tab last asked for, so that checkout can go on with it instead of mailing
// another one: after a code asked for in the popup or the log-in dialog, or after a reload while the
// buyer was in their mailbox. It holds the address and the times, never a code; the proof stays the
// browser's code cookie, which no script can read. It lives in this tab (sessionStorage) for as long
// as the code works, ten minutes at most, and goes when the code was accepted, the buyer signs in or out
// or changes the email.

const KEY = 'mp.email-code';
const MAX_AGE_SECONDS = 10 * 60;
/** Longer than any address the API takes: a value past it was not written here. */
const EMAIL_MAX = 320;

/** Which form changed the request: the one in the page (checkout), or one over or beside it. */
export type CodeForm = 'page' | 'other';

const listeners = new Set<() => void>();

/**
 * Tells the form in the page that another form (the log-in dialog, the popup) asked for a code or
 * gave its request up. One browser has one request, so what the page's form shows is then out of
 * date, whether or not a request is left to go on with.
 */
export function onOtherFormsCode(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

let over: ReturnType<typeof setTimeout> | undefined;

/** The address leaves the tab when its time is over, also where no form reads it again. */
function dropAt(until: number): void {
  clearTimeout(over);
  over = setTimeout(() => readPendingCode(), Math.max(0, until - Date.now()));
}

function tell(by: CodeForm | undefined): void {
  if (by === 'other') for (const listener of [...listeners]) listener();
}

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
  by?: CodeForm,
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
    dropAt(now + lifetime * 1000);
  } catch {
    // Storage is blocked: the buyer asks for a code again.
  }
  tell(by);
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
      ) {
        dropAt(until);
        return {
          email,
          resendIn: Math.min(MAX_AGE_SECONDS, Math.max(0, Math.ceil((resendAt - now) / 1000))),
        };
      }
    }
  } catch {
    // Blocked or not JSON: dropped below.
  }
  clearPendingCode();
  return null;
}

/** `by` is the form that ended the request; the shell's own clean-up leaves it out. */
export function clearPendingCode(by?: CodeForm): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to clear.
  }
  tell(by);
}
